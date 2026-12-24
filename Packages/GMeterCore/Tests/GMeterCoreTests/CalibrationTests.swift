import XCTest
import simd
@testable import GMeterCore

/// Eine Montage: Fahrzeugachsen, ausgedrückt in Gerätekoordinaten.
struct Mount {
    var forward: Vec3
    var up: Vec3
    var right: Vec3 { cross(forward, up) }

    static let upright = Mount(forward: Vec3(0, 0, -1), up: Vec3(0, 1, 0))

    /// Messwert, wie CoreMotion ihn liefert: `userAcceleration` ist der Bewegung entgegengesetzt.
    func sample(time: Double = 0, forward f: Double = 0, right r: Double = 0, up u: Double = 0) -> MotionSample {
        MotionSample(time: time, userAcceleration: -(f * forward + r * right + u * up), gravity: -up)
    }

    func calibration() throws -> Calibration {
        try Calibration(restForce: up, forwardHint: forward, date: Date(timeIntervalSince1970: 0))
    }
}

func assertAxes(_ a: AxisValues, _ long: Double, _ lat: Double, _ vert: Double,
                accuracy: Double = 1e-9, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(a.longitudinal, long, accuracy: accuracy, "längs", file: file, line: line)
    XCTAssertEqual(a.lateral, lat, accuracy: accuracy, "quer", file: file, line: line)
    XCTAssertEqual(a.vertical, vert, accuracy: accuracy, "vertikal", file: file, line: line)
}

final class CalibrationTests: XCTestCase {
    /// Rohe CoreMotion-Werte bei aufrechter Montage, bewusst ohne die Hilfsfunktion von `Mount`.
    private func raw(_ x: Double, _ y: Double, _ z: Double) -> MotionSample {
        MotionSample(time: 0, userAcceleration: Vec3(x, y, z), gravity: Vec3(0, -1, 0))
    }

    private func axes(_ x: Double, _ y: Double, _ z: Double, _ mode: RideMode = .car) throws -> AxisValues {
        try Calibration(restForce: Vec3(0, 1, 0), side: .back, date: .now).axes(raw(x, y, z), mode: mode)
    }

    func testRest() throws {
        assertAxes(try axes(0, 0, 0), 0, 0, 0)
        assertAxes(try axes(0, 0, 0, .other), 0, 0, 0)
        assertAxes(try axes(0, 0, 0, .coaster), 0, 0, 1)
    }

    func testAccelerating() throws { assertAxes(try axes(0, 0, 0.5), 0.5, 0, 0) }
    func testBraking() throws { assertAxes(try axes(0, 0, -1), -1, 0, 0) }
    func testRightTurn() throws { assertAxes(try axes(-1.2, 0, 0), 0, 1.2, 0) }
    func testLeftTurn() throws { assertAxes(try axes(1.2, 0, 0), 0, -1.2, 0) }

    func testCompression() throws {
        assertAxes(try axes(0, -0.3, 0), 0, 0, 0.3)
        assertAxes(try axes(0, -0.3, 0, .coaster), 0, 0, 1.3)
    }

    func testFreeFall() throws {
        assertAxes(try axes(0, 1, 0), 0, 0, -1)
        assertAxes(try axes(0, 1, 0, .coaster), 0, 0, 0)
    }

    func testMountsAgree() throws {
        let c = cos(Double.pi / 6), s = sin(Double.pi / 6)
        let mounts = [
            Mount.upright,
            Mount(forward: Vec3(0, 1, 0), up: Vec3(0, 0, 1)),       // flach, Oberkante vorn
            Mount(forward: Vec3(0, 0, -1), up: Vec3(1, 0, 0)),      // quer
            Mount(forward: Vec3(0, s, -c), up: Vec3(0, c, s)),      // um 30° geneigt
        ]
        for m in mounts {
            assertAxes(try m.calibration().axes(m.sample(forward: 0.4, right: -0.9, up: 0.2), mode: .car), 0.4, -0.9, 0.2)
        }
        // Geneigt: Die gewählte Rückseite wird auf die Waagerechte projiziert.
        let tilted = try Calibration(restForce: mounts[3].up, side: .back, date: .now)
        assertAxes(tilted.axes(mounts[3].sample(forward: 0.4, right: -0.9, up: 0.2), mode: .car), 0.4, -0.9, 0.2)
    }

    func testDriftedGravityEstimateDoesNotChangeResult() throws {
        let calibration = try Mount.upright.calibration()
        let sample = Mount.upright.sample(right: 1)
        var drifted = sample
        drifted.userAcceleration += Vec3(0.3, 0, 0)
        drifted.gravity -= Vec3(0.3, 0, 0)
        assertAxes(calibration.axes(drifted, mode: .car), 0, 1, 0)
        assertAxes(calibration.compensatedAxes(sample), 0, 1, 0)
        assertAxes(calibration.compensatedAxes(drifted), 0, 0.7, 0)
    }

    func testRestMeasurementAverages() throws {
        let samples = (0...200).map { Mount.upright.sample(time: Double($0) / 100, right: $0 % 2 == 0 ? 0.01 : -0.01) }
        XCTAssertEqual(distance(try measureRest(samples), Vec3(0, 1, 0)), 0, accuracy: 1e-3)
    }

    func testRestRejectsMovement() {
        let shaking = (0...200).map { Mount.upright.sample(time: Double($0) / 100, right: $0 % 2 == 0 ? 0.1 : -0.1) }
        XCTAssertThrowsError(try measureRest(shaking)) { XCTAssertEqual($0 as? CalibrationError, .notStill) }
        let falling = (0...200).map { Mount.upright.sample(time: Double($0) / 100, up: -1) }
        XCTAssertThrowsError(try measureRest(falling)) { XCTAssertEqual($0 as? CalibrationError, .notStill) }
    }

    func testRestRejectsTooFewSamples() {
        XCTAssertThrowsError(try measureRest([])) { XCTAssertEqual($0 as? CalibrationError, .tooFewSamples) }
        let short = (0...100).map { Mount.upright.sample(time: Double($0) / 100) }
        XCTAssertThrowsError(try measureRest(short)) { XCTAssertEqual($0 as? CalibrationError, .tooFewSamples) }
    }

    func testVerticalSideIsRejected() {
        XCTAssertThrowsError(try Calibration(restForce: Vec3(0, 1, 0), side: .top, date: .now)) {
            XCTAssertEqual($0 as? CalibrationError, .sideTooVertical)
        }
    }

    /// Fährt mit 0,3 G geradeaus an, optional mit Vibration.
    private func learn(vibration: Double) throws -> (direction: Vec3?, time: Double) {
        var learner = ForwardLearner(restForce: Vec3(0, 1, 0))
        for i in 0..<300 {
            let t = Double(i) / 100
            let shake = vibration * sin(2 * .pi * 25 * t + 0.4)
            if let d = try learner.add(Mount.upright.sample(time: t, forward: 0.3, right: shake, up: shake)) { return (d, t) }
        }
        return (nil, 3)
    }

    func testLearnerFindsForward() throws {
        for vibration in [0, 0.4] {
            let result = try learn(vibration: vibration)
            let direction = try XCTUnwrap(result.direction)
            XCTAssertGreaterThan(dot(direction, Vec3(0, 0, -1)), cos(1 * Double.pi / 180))
            XCTAssertEqual(result.time, 1, accuracy: 0.2)
        }
    }

    func testLearnerIgnoresStandstill() throws {
        var learner = ForwardLearner(restForce: Vec3(0, 1, 0))
        for i in 0..<500 { XCTAssertNil(try learner.add(Mount.upright.sample(time: Double(i) / 100, right: 0.05))) }
        XCTAssertEqual(learner.progress, 0)
    }

    func testLearnerRejectsMixedDirections() {
        var learner = ForwardLearner(restForce: Vec3(0, 1, 0))
        XCTAssertThrowsError(try (0..<300).forEach { i in
            let straight = (i / 50) % 2 == 0
            _ = try learner.add(Mount.upright.sample(time: Double(i) / 100, forward: straight ? 0.3 : 0, right: straight ? 0 : 0.3))
        }) { XCTAssertEqual($0 as? CalibrationError, .directionUnclear) }
    }

    func testLearnerRejectsTurningWhileLaunching() {
        var learner = ForwardLearner(restForce: Vec3(0, 1, 0))
        XCTAssertThrowsError(try (0..<300).forEach { i in
            _ = try learner.add(Mount.upright.sample(time: Double(i) / 100, forward: 0.3, right: i < 65 ? 0 : 0.3))
        }) { XCTAssertEqual($0 as? CalibrationError, .directionUnclear) }
    }

    func testUnitConversion() {
        XCTAssertEqual(metersPerSecondSquaredToG(9.80665), 1, accuracy: 1e-12)
        XCTAssertEqual(gToMetersPerSecondSquared(2), 19.6133, accuracy: 1e-12)
    }
}
