import Foundation
import GMeterCore

/// Verarbeitet Messwerte abseits des Main Threads. Alle Zustände werden nur auf `queue` benutzt.
final class MeasurementPipeline: @unchecked Sendable {
    struct Snapshot: Sendable {
        var current = AxisValues()
        var peaks = DirectionValues()
        var elapsed = 0.0
        var measuredRate = 0.0
        var captureProgress = 0.0
        /// Das Handy sitzt gerade nicht mehr so wie beim Nullen.
        var mountMoved = false
    }

    private enum Capture {
        case rest(start: Double, samples: [MotionSample])
        case learn(ForwardLearner)
    }

    private let queue = DispatchQueue(label: "de.gmeter.measurement", qos: .userInitiated)
    private let store: SessionStore
    private let onUpdate: @Sendable (Snapshot) -> Void
    private let onFailure: @Sendable (Error) -> Void

    private var snapshot = Snapshot()
    private var calibration: Calibration?
    private var mode = RideMode.car
    private var filter = LowPassFilter()
    private var analyzer = SessionAnalyzer()
    private var recorder: SessionRecorder?
    private var mountMonitor: MountMonitor?
    private var isInterrupted = false
    private var lastRecordedTime: Double?
    private var capture: (kind: Capture, done: CheckedContinuation<Vec3, Error>)?
    private var rateWindow = (start: 0.0, count: 0)
    private var lastPublish = 0.0

    init(store: SessionStore, onUpdate: @escaping @Sendable (Snapshot) -> Void, onFailure: @escaping @Sendable (Error) -> Void) {
        self.store = store
        self.onUpdate = onUpdate
        self.onFailure = onFailure
    }

    func start(_ source: MotionSource, rate: Double) {
        source.start(rate: rate, queue: queue) { [weak self] result in
            switch result {
            case .success(let sample): self?.process(sample)
            case .failure(let error): self?.onFailure(error)
            }
        }
    }

    func configure(calibration: Calibration?, mode: RideMode) {
        queue.async { [self] in
            self.calibration = calibration
            self.mode = mode
            resetDisplay()
        }
    }

    func resetPeaks() { queue.async { [self] in analyzer = SessionAnalyzer() } }

    // MARK: Aufnahme

    func startRecording(mode: RideMode, origin: SampleOrigin, rate: Double, calibration: Calibration) throws {
        try queue.sync {
            recorder = try store.startRecording(mode: mode, origin: origin, sampleRate: rate, calibration: calibration, date: .now)
            // In der Achterbahn gehört jede Lage zur Fahrt.
            mountMonitor = mode == .coaster ? nil : MountMonitor(up: calibration.up)
            snapshot.mountMoved = false
            isInterrupted = false
            lastRecordedTime = nil
            snapshot.elapsed = 0
            resetDisplay()
        }
    }

    /// Pause oder Hintergrund: sofort sichern, die Dauer der Lücke folgt beim Fortsetzen.
    func interrupt() {
        queue.sync {
            isInterrupted = true
            recorder?.markGap(wallSeconds: 0)
        }
    }

    func resume(afterWallSeconds seconds: Double) {
        queue.async { [self] in
            recorder?.markGap(wallSeconds: seconds)
            isInterrupted = false
        }
    }

    /// Liefert die Session und einen Schreibfehler, wenn die letzten Messwerte fehlen.
    func finishRecording() async throws -> (meta: SessionMeta?, lost: Error?) {
        try await perform { [self] in
            defer {
                recorder = nil
                mountMonitor = nil
                snapshot.mountMoved = false
            }
            return (try recorder?.finish(), recorder?.writeError)
        }
    }

    /// Läuft auf der Warteschlange, damit sich Rettung und Aufnahme nie überschneiden.
    func perform<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { c in queue.async { c.resume(with: Result(catching: work)) } }
    }

    // MARK: Kalibrierung

    func measureRest() async throws -> Vec3 {
        // 0,7 s warten, damit das Antippen nicht mitgemessen wird.
        try await capture(.rest(start: ProcessInfo.processInfo.systemUptime + 0.7, samples: []))
    }

    func learnForward(restForce: Vec3) async throws -> Vec3 {
        try await capture(.learn(ForwardLearner(restForce: restForce)))
    }

    func cancelCapture() { queue.async { [self] in endCapture(.failure(CancellationError())) } }

    private func capture(_ kind: Capture) async throws -> Vec3 {
        try await withCheckedThrowingContinuation { c in
            queue.async { [self] in
                endCapture(.failure(CancellationError()))
                capture = (kind, c)
            }
        }
    }

    private func endCapture(_ result: Result<Vec3, Error>) {
        let done = capture?.done
        capture = nil
        snapshot.captureProgress = 0
        done?.resume(with: result)
    }

    private func advanceCapture(_ sample: MotionSample) {
        guard let current = capture else { return }
        do {
            switch current.kind {
            case .rest(let start, var samples):
                guard sample.time >= start else { return }
                samples.append(sample)
                capture?.kind = .rest(start: start, samples: samples)
                snapshot.captureProgress = min(1, (sample.time - samples[0].time) / restDuration)
                if snapshot.captureProgress >= 1 { endCapture(.success(try GMeterCore.measureRest(samples))) }
            case .learn(var learner):
                let direction = try learner.add(sample)
                capture?.kind = .learn(learner)
                snapshot.captureProgress = learner.progress
                if let direction { endCapture(.success(direction)) }
            }
        } catch {
            endCapture(.failure(error))
        }
    }

    // MARK: Messwerte

    private func resetDisplay() {
        filter = LowPassFilter()
        analyzer = SessionAnalyzer()
        snapshot.current = AxisValues()
        snapshot.peaks = DirectionValues()
    }

    private func process(_ sample: MotionSample) {
        rateWindow.count += 1
        let span = sample.time - rateWindow.start
        if span >= 1 || span < 0 {
            snapshot.measuredRate = span < 2 ? Double(rateWindow.count) / max(span, 1) : 0
            rateWindow = (sample.time, 0)
        }
        advanceCapture(sample)

        if let calibration {
            let axes = calibration.axes(sample, mode: mode)
            snapshot.current = filter.add(TimedAxes(time: sample.time, axes: axes))
            if !isInterrupted || recorder == nil {
                analyzer.add(TimedAxes(time: sample.time, axes: axes))
            }
            snapshot.peaks = analyzer.summary.peak
        }

        if let recorder, !isInterrupted {
            do {
                let recorded = try recorder.append(sample)
                let time = recorded.time
                // Ungültige Messwerte kommen mit alter Zeit zurück und werden nicht gespeichert.
                if lastRecordedTime.map({ time > $0 }) ?? true { mountMonitor?.add(recorded) }
                snapshot.mountMoved = mountMonitor?.movement?.returned == false
                if let last = lastRecordedTime, time - last <= gapThreshold { snapshot.elapsed += time - last }
                lastRecordedTime = time
            } catch {
                isInterrupted = true // Nur einmal melden, das Modell beendet die Aufnahme.
                onFailure(error)
            }
        }

        if sample.time - lastPublish >= 1 / 30 || sample.time < lastPublish {
            lastPublish = sample.time
            onUpdate(snapshot)
        }
    }
}
