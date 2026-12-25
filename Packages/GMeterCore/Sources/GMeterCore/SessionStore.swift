import Foundation
import simd

public enum SessionStatus: String, Codable, Sendable { case recording, complete, recovered }
public enum SampleOrigin: String, Codable, Sendable { case sensor, demo }

public struct SessionMeta: Codable, Identifiable, Equatable, Sendable {
    public var formatVersion = 1
    public var id: UUID
    public var date: Date
    public var mode: RideMode
    public var origin: SampleOrigin
    public var sampleRate: Double
    public var calibration: Calibration
    public var status: SessionStatus
    public var summary: SessionSummary
}

public func analyze(_ samples: [MotionSample], calibration: Calibration, mode: RideMode) -> SessionSummary {
    func summary(_ samples: some Sequence<MotionSample>) -> SessionSummary {
        var analyzer = SessionAnalyzer()
        for s in samples { analyzer.add(TimedAxes(time: s.time, axes: calibration.axes(s, mode: mode))) }
        return analyzer.summary
    }

    var result = summary(samples)
    // In der Achterbahn gehört jede Lage zur Fahrt.
    guard mode != .coaster else { return result }
    var monitor = MountMonitor(up: calibration.up)
    for s in samples { monitor.add(s) }
    guard let moved = monitor.movement else { return result }
    result.mountMoved = moved
    if !moved.returned {
        let valid = summary(samples.lazy.filter { $0.time < moved.time })
        result.peak = valid.peak
        result.held = valid.held
    }
    return result
}

/// Erkennt ein abgenommenes oder verrutschtes Handy: über 1 s mehr als 30° gegen die genullte Lage gekippt.
/// Startwerte: So stark neigt sich kein Auto, die Schwerkraftschätzung von iOS kann in langen Kurven aber abweichen.
/// Deshalb wird nur verworfen, was danach nie wieder zur genullten Lage passt.
public struct MountMonitor: Sendable {
    private let up: Vec3
    private var lastStable = 0.0
    private var stableSince: Double?, tiltedSince: Double?
    public private(set) var movement: MountMovement?

    public init(up: Vec3) { self.up = up }

    /// `s.time` ist die Zeit ab Aufnahmestart.
    public mutating func add(_ s: MotionSample) {
        let cosine = dot(normalize(-s.gravity), up)
        stableSince = cosine >= cos(10 * Double.pi / 180) ? stableSince ?? s.time : nil
        tiltedSince = cosine < cos(30 * Double.pi / 180) ? tiltedSince ?? s.time : nil
        if let stableSince, s.time - stableSince >= 1 {
            lastStable = s.time
            movement?.returned = true
        }
        if let tiltedSince, s.time - tiltedSince >= 1, movement?.returned != false {
            // 1 s Vorlauf, denn schon das Greifen erschüttert das Handy.
            movement = MountMovement(time: max(0, lastStable - 1), returned: false)
        }
    }
}

/// Ein Ordner je Session: `meta.json` plus `samples.bin` (laufend) oder `samples.zlib` (fertig).
/// Solange `samples.bin` existiert, gilt sie als maßgeblich.
public struct SessionStore: Sendable {
    private let directory: URL

    public init(directory: URL) { self.directory = directory }

    private func folder(_ id: UUID) -> URL { directory.appendingPathComponent(id.uuidString) }
    private func metaURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("meta.json") }
    private func rawURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("samples.bin") }
    private func compressedURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("samples.zlib") }

    public func startRecording(mode: RideMode, origin: SampleOrigin, sampleRate: Double,
                               calibration: Calibration, date: Date) throws -> SessionRecorder {
        let meta = SessionMeta(id: UUID(), date: date, mode: mode, origin: origin, sampleRate: sampleRate,
                               calibration: calibration, status: .recording, summary: SessionSummary())
        try FileManager.default.createDirectory(at: folder(meta.id), withIntermediateDirectories: true)
        try Data().write(to: rawURL(meta.id))
        try write(meta)
        return SessionRecorder(store: self, meta: meta, handle: try FileHandle(forWritingTo: rawURL(meta.id)))
    }

    /// Stellt Aufnahmen nach einem Abbruch fertig. Nie während einer Aufnahme aufrufen.
    /// Lässt sich eine nicht abschließen, etwa bei vollem Speicher, kommt sie mit Status `recording` und
    /// berechneter Zusammenfassung zurück. Ihre Messwerte bleiben lesbar.
    public func recoverUnfinished() throws -> [SessionMeta] {
        try list().compactMap { meta in
            guard FileManager.default.fileExists(atPath: rawURL(meta.id).path) else { return nil }
            if let done = try? finalize(meta, status: meta.status == .recording ? .recovered : meta.status) { return done }
            var kept = meta
            kept.status = .recording
            kept.summary = analyze((try? samples(for: meta.id)) ?? [], calibration: meta.calibration, mode: meta.mode)
            return kept
        }
    }

    /// Alle lesbaren Sessions, neueste zuerst.
    public func list() throws -> [SessionMeta] {
        guard FileManager.default.fileExists(atPath: directory.path) else { return [] }
        return try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .compactMap(UUID.init(uuidString:))
            .compactMap { try? JSONDecoder().decode(SessionMeta.self, from: Data(contentsOf: metaURL($0))) }
            .sorted { $0.date > $1.date }
    }

    public func samples(for id: UUID) throws -> [MotionSample] {
        if FileManager.default.fileExists(atPath: rawURL(id).path) {
            return SampleCoding.decode(try Data(contentsOf: rawURL(id)))
        }
        return SampleCoding.decode(try decompress(Data(contentsOf: compressedURL(id))))
    }

    public func delete(_ id: UUID) throws { try FileManager.default.removeItem(at: folder(id)) }

    func finalize(_ meta: SessionMeta, status: SessionStatus) throws -> SessionMeta {
        let raw = try Data(contentsOf: rawURL(meta.id))
        let samples = SampleCoding.decode(raw)
        try compress(raw).write(to: compressedURL(meta.id), options: .atomic)
        guard try decompress(Data(contentsOf: compressedURL(meta.id))) == raw else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var done = meta
        done.status = status
        done.summary = analyze(samples, calibration: meta.calibration, mode: meta.mode)
        try write(done)
        try FileManager.default.removeItem(at: rawURL(meta.id))
        return done
    }

    private func write(_ meta: SessionMeta) throws {
        try JSONEncoder().encode(meta).write(to: metaURL(meta.id), options: .atomic)
    }

    private func compress(_ data: Data) throws -> Data {
        data.isEmpty ? data : try (data as NSData).compressed(using: .zlib) as Data
    }

    private func decompress(_ data: Data) throws -> Data {
        data.isEmpty ? data : try (data as NSData).decompressed(using: .zlib) as Data
    }
}

/// 32 Byte je Messwert, little-endian: Zeit als Float64, dann `userAcceleration` und `gravity` als Float32.
enum SampleCoding {
    static let size = 32

    static func append(_ s: MotionSample, to data: inout Data) {
        withUnsafeBytes(of: s.time.bitPattern.littleEndian) { data.append(contentsOf: $0) }
        for v in [s.userAcceleration, s.gravity] {
            for i in 0..<3 {
                withUnsafeBytes(of: Float(v[i]).bitPattern.littleEndian) { data.append(contentsOf: $0) }
            }
        }
    }

    /// Ein angeschnittener letzter Datensatz wird verworfen.
    static func decode(_ data: Data) -> [MotionSample] {
        data.withUnsafeBytes { bytes in
            stride(from: 0, to: bytes.count - bytes.count % size, by: size).map { base in
                func float(_ i: Int) -> Double {
                    let bits = bytes.loadUnaligned(fromByteOffset: base + 8 + 4 * i, as: UInt32.self)
                    return Double(Float(bitPattern: UInt32(littleEndian: bits)))
                }
                let time = bytes.loadUnaligned(fromByteOffset: base, as: UInt64.self)
                return MotionSample(time: Double(bitPattern: UInt64(littleEndian: time)),
                                    userAcceleration: Vec3(float(0), float(1), float(2)),
                                    gravity: Vec3(float(3), float(4), float(5)))
            }
        }
    }
}

/// Schreibt eine laufende Aufnahme. Nicht threadsicher: immer aus derselben Warteschlange benutzen.
public final class SessionRecorder {
    private let store: SessionStore
    private let meta: SessionMeta
    private var handle: FileHandle?
    private var buffer = Data()
    private var last: (sensor: Double, recorded: Double)?
    private var lastFlush = 0.0
    private var pendingGap: Double?
    /// Gesetzt, wenn Messwerte nicht mehr geschrieben werden konnten.
    public private(set) var writeError: Error?

    init(store: SessionStore, meta: SessionMeta, handle: FileHandle) {
        self.store = store
        self.meta = meta
        self.handle = handle
    }

    /// Sichert den Messwert und liefert ihn mit der Zeit ab Aufnahmestart zurück.
    public func append(_ s: MotionSample) throws -> MotionSample {
        guard handle != nil else { throw writeError ?? CocoaError(.fileWriteUnknown) }
        var out = s
        if let last {
            out.time = last.recorded + (pendingGap.map { max(1, $0) } ?? s.time - last.sensor)
        } else {
            out.time = 0
        }
        guard s.time.isFinite, length(s.userAcceleration).isFinite, length(s.gravity).isFinite,
              last == nil || out.time > last!.recorded else {
            out.time = last?.recorded ?? 0
            return out
        }
        pendingGap = nil
        last = (s.time, out.time)
        SampleCoding.append(out, to: &buffer)
        if out.time - lastFlush >= 0.5 { try flush() }
        return out
    }

    /// Trennt die Aufnahme. Die Dauer kommt von außen, weil die Sensoruhr im Ruhezustand stehen bleibt.
    public func markGap(wallSeconds: Double) {
        if last != nil { pendingGap = (pendingGap ?? 0) + wallSeconds }
        try? flush() // Ein Fehler schließt die Datei, der nächste `append` meldet ihn.
    }

    public func finish() throws -> SessionMeta {
        try? flush() // Bereits Gesichertes wird trotzdem fertiggestellt, `writeError` meldet den Verlust.
        try? handle?.close()
        handle = nil
        return try store.finalize(meta, status: .complete)
    }

    private func flush() throws {
        guard let handle, !buffer.isEmpty else { return }
        do {
            try handle.write(contentsOf: buffer)
        } catch {
            // Nicht weiterschreiben: Hinter einem halben Datensatz wäre alles Folgende verschoben.
            try? handle.close()
            self.handle = nil
            buffer.removeAll()
            writeError = error
            throw error
        }
        buffer.removeAll(keepingCapacity: true)
        lastFlush = last?.recorded ?? 0
    }
}
