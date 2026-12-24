import XCTest
import simd
@testable import GMeterCore

final class SessionStoreTests: XCTestCase {
    private var directory: URL!
    private var store: SessionStore!

    override func setUp() {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        store = SessionStore(directory: directory)
    }

    override func tearDown() { try? FileManager.default.removeItem(at: directory) }

    private func start(date: Date = Date(timeIntervalSince1970: 1_000)) throws -> SessionRecorder {
        try store.startRecording(mode: .car, origin: .sensor, sampleRate: 100,
                                 calibration: try Mount.upright.calibration(), date: date)
    }

    private func drive(_ n: Int, from first: Int = 0) -> [MotionSample] {
        (first..<(first + n)).map {
            let t = Double($0) / 100
            return Mount.upright.sample(time: 5_000 + t, forward: 0.5 * sin(t), right: 1.2 * sin(t / 3), up: 0.1)
        }
    }

    private func files(_ id: UUID) throws -> Set<String> {
        Set(try FileManager.default.contentsOfDirectory(atPath: directory.appendingPathComponent(id.uuidString).path))
    }

    private func binURL(_ id: UUID) -> URL { directory.appendingPathComponent(id.uuidString).appendingPathComponent("samples.bin") }

    func testRoundTrip() throws {
        let recorder = try start()
        let input = drive(1000)
        for s in input { _ = try recorder.append(s) }
        let meta = try recorder.finish()
        XCTAssertEqual(meta.status, .complete)
        XCTAssertEqual(try store.list(), [meta])
        XCTAssertEqual(try files(meta.id), ["meta.json", "samples.zlib"])
        let output = try store.samples(for: meta.id)
        XCTAssertEqual(output.count, 1000)
        for (a, b) in zip(input, output) {
            XCTAssertEqual(a.time - 5_000, b.time, accuracy: 1e-6)
            XCTAssertLessThan(distance(a.userAcceleration, b.userAcceleration), 1e-6)
            XCTAssertLessThan(distance(a.gravity, b.gravity), 1e-6)
        }
        XCTAssertEqual(meta.summary, analyze(output, calibration: meta.calibration, mode: .car))
        XCTAssertEqual(meta.summary.duration, 9.99, accuracy: 1e-6)
        XCTAssertGreaterThan(meta.summary.peak.accelerating, 0.49)
    }

    func testRecoveryAfterCrash() throws {
        var recorder: SessionRecorder? = try start()
        for s in drive(1000) { _ = try recorder!.append(s) }
        recorder = nil
        let id = try XCTUnwrap(try store.list().first).id
        let handle = try FileHandle(forWritingTo: binURL(id))
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(repeating: 7, count: 10))
        try handle.close()

        let recovered = try store.recoverUnfinished()
        XCTAssertEqual(recovered.map(\.id), [id])
        XCTAssertEqual(recovered[0].status, .recovered)
        let samples = try store.samples(for: id)
        XCTAssertGreaterThanOrEqual(samples.count, 900)
        XCTAssertEqual(recovered[0].summary, analyze(samples, calibration: recovered[0].calibration, mode: .car))
        XCTAssertEqual(try store.list(), recovered)
        XCTAssertEqual(try store.recoverUnfinished(), [])
    }

    func testRecoveryAfterCrashDuringCompression() throws {
        let recorder = try start()
        for s in drive(500) { _ = try recorder.append(s) }
        recorder.markGap(wallSeconds: 1)
        let id = try XCTUnwrap(try store.list().first).id
        try Data([1, 2, 3]).write(to: directory.appendingPathComponent(id.uuidString).appendingPathComponent("samples.zlib"))
        XCTAssertEqual(try store.recoverUnfinished().count, 1)
        XCTAssertEqual(try store.samples(for: id).count, 500)
    }

    func testMarkedGapSurvivesStoppedSensorClock() throws {
        let recorder = try start()
        for s in drive(100) { _ = try recorder.append(s) }
        recorder.markGap(wallSeconds: 60)
        let returned = try drive(100, from: 100).map { try recorder.append($0).time }
        let meta = try recorder.finish()
        let times = try store.samples(for: meta.id).map(\.time)
        XCTAssertEqual(times[100] - times[99], 60, accuracy: 1e-6)
        XCTAssertEqual(times[101] - times[100], 0.01, accuracy: 1e-6)
        XCTAssertEqual(returned, Array(times.suffix(100)))
        XCTAssertEqual(meta.summary.duration, 1.98, accuracy: 1e-6)
    }

    func testShortPauseStillCreatesGap() throws {
        let recorder = try start()
        for s in drive(10) { _ = try recorder.append(s) }
        recorder.markGap(wallSeconds: 0.1)
        XCTAssertEqual(try recorder.append(drive(1, from: 10)[0]).time, 1.09, accuracy: 1e-6)
    }

    func testGapDurationsAddUp() throws {
        let recorder = try start()
        for s in drive(10) { _ = try recorder.append(s) }
        recorder.markGap(wallSeconds: 0) // Pause: nur sichern
        recorder.markGap(wallSeconds: 30) // Fortsetzen: Dauer bekannt
        XCTAssertEqual(try recorder.append(drive(1, from: 10)[0]).time, 30.09, accuracy: 1e-6)
    }

    func testInvalidSamplesAreNotStored() throws {
        let recorder = try start()
        for s in drive(10) { _ = try recorder.append(s) }
        _ = try recorder.append(drive(1, from: 3)[0])
        _ = try recorder.append(Mount.upright.sample(time: 5_001, right: .nan))
        XCTAssertEqual(try store.samples(for: try recorder.finish().id).count, 10)
    }

    func testDamagedSessionDoesNotHideOthers() throws {
        let good = try start().finish()
        let bad = try start().finish()
        try Data("kaputt".utf8).write(to: directory.appendingPathComponent(bad.id.uuidString).appendingPathComponent("meta.json"))
        XCTAssertEqual(try store.list(), [good])
        XCTAssertNoThrow(try store.recoverUnfinished())
    }

    func testVeryShortRecording() throws {
        for n in 0...2 {
            let recorder = try start()
            for s in drive(n) { _ = try recorder.append(s) }
            let meta = try recorder.finish()
            XCTAssertEqual(meta.summary.peak, DirectionValues())
            XCTAssertEqual(try store.samples(for: meta.id).count, n)
        }
        XCTAssertEqual(try store.list().count, 3)
    }

    func testListIsNewestFirstAndEmptyWithoutDirectory() throws {
        XCTAssertEqual(try store.list(), [])
        let old = try start(date: Date(timeIntervalSince1970: 1)).finish()
        let new = try start(date: Date(timeIntervalSince1970: 2)).finish()
        XCTAssertEqual(try store.list(), [new, old])
    }

    func testDelete() throws {
        let meta = try start().finish()
        try store.delete(meta.id)
        XCTAssertEqual(try store.list(), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.appendingPathComponent(meta.id.uuidString).path))
    }
}
