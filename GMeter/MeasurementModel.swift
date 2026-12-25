import GMeterCore
import SwiftUI
import UIKit

@MainActor @Observable
final class MeasurementModel {
    /// `busy`: Sessions werden gerettet oder gespeichert, eine neue Aufnahme muss warten.
    enum RecordingState { case idle, recording, paused, busy }

    private(set) var state = RecordingState.busy { didSet { updateIdleTimer() } }
    private(set) var current = AxisValues()
    private(set) var livePeaks = DirectionValues()
    private(set) var measuredRate = 0.0
    private(set) var elapsed = 0.0
    private(set) var captureProgress = 0.0
    private(set) var isMountMoved = false
    /// Vollbild mit Fahransicht und danach Ergebnis.
    private(set) var isDriving = false
    /// Die zuletzt gespeicherte Session für das Ergebnis.
    private(set) var finished: SessionMeta?
    private(set) var calibration: Calibration?
    private(set) var sessions: [SessionMeta] = []
    /// Lesbar, aber noch nicht abgeschlossen, etwa wegen vollen Speichers.
    private var unfinished: [SessionMeta] = []
    var message: String?

    var mode: RideMode {
        didSet {
            UserDefaults.standard.set(mode.rawValue, forKey: "mode")
            pipeline.configure(calibration: calibration, mode: mode)
        }
    }
    var sampleRate: Double {
        didSet {
            UserDefaults.standard.set(sampleRate, forKey: "sampleRate")
            if isRunning { pipeline.start(restarted(source), rate: sampleRate) }
        }
    }
    var keepAwake: Bool {
        didSet {
            UserDefaults.standard.set(keepAwake, forKey: "keepAwake")
            updateIdleTimer()
        }
    }

    var isDemo: Bool { source.origin == .demo }
    var isSensorAvailable: Bool { source.isAvailable }

    private let source = makeMotionSource()
    private let store = SessionStore(directory: .documentsDirectory.appending(path: "Sessions"))
    @ObservationIgnored private var pipeline: MeasurementPipeline!
    private var isRunning = false
    private var isCapturing = false { didSet { updateIdleTimer() } }
    /// Läuft auch im Ruhezustand weiter, anders als die Sensoruhr.
    private var interruptedAt: ContinuousClock.Instant?

    init() {
        let defaults = UserDefaults.standard
        mode = defaults.string(forKey: "mode").flatMap(RideMode.init) ?? .car
        sampleRate = defaults.double(forKey: "sampleRate") == 50 ? 50 : 100
        keepAwake = defaults.object(forKey: "keepAwake") as? Bool ?? true
        calibration = defaults.data(forKey: "calibration").flatMap { try? JSONDecoder().decode(Calibration.self, from: $0) }

        pipeline = MeasurementPipeline(store: store) { [weak self] snapshot in
            DispatchQueue.main.async { self?.apply(snapshot) }
        } onFailure: { [weak self] error in
            DispatchQueue.main.async { self?.fail(error) }
        }
        pipeline.configure(calibration: calibration, mode: mode)
        Task {
            await recover()
            state = .idle
        }
    }

    private func apply(_ s: MeasurementPipeline.Snapshot) {
        current = s.current
        livePeaks = s.peaks
        elapsed = s.elapsed
        if measuredRate != s.measuredRate { measuredRate = s.measuredRate }
        if captureProgress != s.captureProgress { captureProgress = s.captureProgress }
        if isMountMoved != s.mountMoved { isMountMoved = s.mountMoved }
    }

    private func fail(_ error: Error) {
        if state == .recording {
            stopRecording(because: "Aufnahme beendet: \(error.localizedDescription) Bis dahin gesicherte Daten bleiben erhalten.")
        } else {
            message = "Sensorfehler: \(error.localizedDescription)"
        }
    }

    private func restarted(_ source: MotionSource) -> MotionSource {
        source.stop()
        return source
    }

    private func updateIdleTimer() {
        UIApplication.shared.isIdleTimerDisabled = keepAwake && (state == .recording || isCapturing)
    }

    // MARK: Aufnahme

    func startRecording() {
        guard state == .idle, let calibration else { return }
        do {
            try pipeline.startRecording(mode: mode, origin: source.origin, rate: sampleRate, calibration: calibration)
            message = nil
            finished = nil
            state = .recording
            isDriving = true
            AppDelegate.lockOrientation()
        } catch {
            message = "Aufnahme nicht möglich: \(error.localizedDescription)"
        }
    }

    func pause() {
        guard state == .recording else { return }
        pipeline.interrupt()
        interruptedAt = .now
        state = .paused
    }

    func resume() {
        guard state == .paused else { return }
        endInterruption()
        state = .recording
    }

    func stopRecording() { stopRecording(because: nil) }

    /// Schließt das Ergebnis.
    func closeDrive() {
        guard state == .idle else { return }
        isDriving = false // `finished` bleibt bis zum nächsten Start, sonst blitzt beim Schließen die Fahransicht auf.
        message = nil
    }

    private func stopRecording(because reason: String?) {
        guard state == .recording || state == .paused else { return }
        state = .busy
        interruptedAt = nil
        AppDelegate.unlockOrientation()
        Task {
            do {
                let (meta, lost) = try await pipeline.finishRecording()
                message = reason ?? lost.map { "Gespeichert, aber die letzten Messwerte fehlen: \($0.localizedDescription)" }
                    ?? message // Ein Hinweis auf eine Unterbrechung bleibt im Ergebnis sichtbar.
                finished = meta
                isDriving = meta != nil
                reloadSessions()
            } catch {
                await recover()
                message = [reason, "Speichern unvollständig: \(error.localizedDescription)", unfinishedText]
                    .compactMap { $0 }.joined(separator: " ")
                isDriving = false
            }
            state = .idle
        }
    }

    func resetPeaks() { pipeline.resetPeaks() }

    @discardableResult
    private func endInterruption() -> Double {
        guard let start = interruptedAt else { return 0 }
        let seconds = (ContinuousClock.now - start) / .seconds(1)
        pipeline.resume(afterWallSeconds: seconds)
        interruptedAt = nil
        return seconds
    }

    func scenePhaseChanged(_ phase: ScenePhase) {
        switch phase {
        case .active where !isRunning:
            isRunning = true
            if state == .recording {
                let seconds = endInterruption()
                message = "Die Messung war \(Int(seconds.rounded())) s unterbrochen, weil GMeter nicht im Vordergrund war."
            }
            if source.isAvailable { pipeline.start(source, rate: sampleRate) }
        case .background where isRunning:
            isRunning = false
            source.stop()
            pipeline.cancelCapture()
            if state == .recording {
                pipeline.interrupt()
                interruptedAt = .now
            }
        default: break
        }
    }

    // MARK: Kalibrierung

    func measureRest() async throws -> Vec3 {
        try await capturing(.rest) { try await self.pipeline.measureRest() }
    }

    func learnForward(restForce: Vec3) async throws -> Vec3 {
        try await capturing(.launch) { try await self.pipeline.learnForward(restForce: restForce) }
    }

    func cancelCapture() { pipeline.cancelCapture() }

    func saveCalibration(_ c: Calibration) {
        calibration = c
        UserDefaults.standard.set(try? JSONEncoder().encode(c), forKey: "calibration")
        pipeline.configure(calibration: c, mode: mode)
    }

    private enum Capture { case rest, launch }

    private func capturing(_ kind: Capture, _ work: () async throws -> Vec3) async throws -> Vec3 {
        isCapturing = true
        defer { isCapturing = false }
        #if targetEnvironment(simulator)
        let demo = source as? DemoMotionSource
        demo?.show(kind == .rest ? .standstill : .launch)
        defer { demo?.show(.drive) }
        #endif
        return try await work()
    }

    // MARK: Sessions

    private var unfinishedText: String? {
        unfinished.isEmpty ? nil
            : "\(unfinished.count) Aufnahme(n) noch nicht abgeschlossen. Gib Speicher frei und starte GMeter neu. Lösche die App nicht."
    }

    private func recover() async {
        let store = store
        do {
            let found = try await pipeline.perform { try store.recoverUnfinished() }
            unfinished = found.filter { $0.status == .recording }
            let count = found.count - unfinished.count
            let rescued = count == 0 ? nil : count == 1 ? "Eine unterbrochene Aufnahme wurde wiederhergestellt."
                : "\(count) unterbrochene Aufnahmen wurden wiederhergestellt."
            let text = [rescued, unfinishedText].compactMap { $0 }.joined(separator: " ")
            if !text.isEmpty { message = text }
        } catch {
            message = "Sessions nicht lesbar: \(error.localizedDescription)"
        }
        reloadSessions()
    }

    private func reloadSessions() {
        do {
            sessions = try store.list().compactMap { meta in
                meta.status == .recording ? unfinished.first { $0.id == meta.id } : meta
            }
        } catch {
            message = "Sessions nicht lesbar: \(error.localizedDescription)"
        }
    }

    func delete(_ meta: SessionMeta) {
        do { try store.delete(meta.id) } catch { message = "Löschen fehlgeschlagen: \(error.localizedDescription)" }
        reloadSessions()
    }

    nonisolated func samples(for id: UUID) async throws -> [MotionSample] { try store.samples(for: id) }

    nonisolated func export(_ meta: SessionMeta, as format: ExportFormat) async throws -> URL {
        let folder = URL.temporaryDirectory.appending(path: "Export")
        try? FileManager.default.removeItem(at: folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return try exportSession(meta, samples: store.samples(for: meta.id), format: format, to: folder)
    }
}
