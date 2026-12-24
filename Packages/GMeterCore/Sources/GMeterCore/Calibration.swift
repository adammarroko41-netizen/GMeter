import Foundation
import simd

/// Geräteseite, die in Fahrtrichtung zeigt.
public enum DeviceSide: String, Codable, CaseIterable, Sendable {
    case back, display, top, bottom, left, right

    var direction: Vec3 {
        switch self {
        case .back: Vec3(0, 0, -1)
        case .display: Vec3(0, 0, 1)
        case .top: Vec3(0, 1, 0)
        case .bottom: Vec3(0, -1, 0)
        case .left: Vec3(-1, 0, 0)
        case .right: Vec3(1, 0, 0)
        }
    }
}

public enum CalibrationError: Error, Equatable {
    case tooFewSamples, notStill, sideTooVertical, directionUnclear
}

/// Nullpunkt und Achsen einer festen Montage.
public struct Calibration: Codable, Equatable, Sendable {
    /// Spürbare Kraft im Stand.
    public let restForce: Vec3
    /// Fahrtrichtung, senkrecht zu `up`, Länge 1.
    public let forward: Vec3
    public let date: Date

    public var up: Vec3 { normalize(restForce) }
    public var right: Vec3 { cross(forward, up) }

    public init(restForce: Vec3, forwardHint: Vec3, date: Date) throws {
        let up = normalize(restForce)
        let hint = normalize(forwardHint)
        let level = hint - dot(hint, up) * up
        guard length(level) >= 0.5 else { throw CalibrationError.sideTooVertical }
        self.restForce = restForce
        self.forward = normalize(level)
        self.date = date
    }

    public init(restForce: Vec3, side: DeviceSide, date: Date) throws {
        try self.init(restForce: restForce, forwardHint: side.direction, date: date)
    }

    /// Auto und Sonstiges ziehen den Stand ab, Achterbahn zeigt die spürbare Kraft samt Schwerkraft.
    public func axes(_ sample: MotionSample, mode: RideMode) -> AxisValues {
        project(mode == .coaster ? sample.feltForce : sample.feltForce - restForce)
    }

    /// Vergleichswert mit der laufenden Schwerkraftschätzung von iOS.
    public func compensatedAxes(_ sample: MotionSample) -> AxisValues {
        project(-sample.userAcceleration)
    }

    private func project(_ v: Vec3) -> AxisValues {
        AxisValues(longitudinal: dot(v, forward), lateral: dot(v, right), vertical: dot(v, up))
    }
}

public let restDuration = 2.0

/// Mittelt die spürbare Kraft im Stand und lehnt Bewegung ab.
public func measureRest(_ samples: [MotionSample]) throws -> Vec3 {
    guard let first = samples.first, let last = samples.last,
          samples.count >= 20, last.time - first.time >= restDuration - 0.05
    else { throw CalibrationError.tooFewSamples }
    let n = Double(samples.count)
    let mean = samples.reduce(Vec3.zero) { $0 + $1.feltForce } / n
    let deviation = (samples.reduce(0) { $0 + distance_squared($1.feltForce, mean) } / n).squareRoot()
    guard deviation <= 0.03, abs(length(mean) - 1) <= 0.1 else { throw CalibrationError.notStill }
    return mean
}

/// Lernt die Fahrtrichtung aus kurzem, geradem Anfahren vorwärts.
public struct ForwardLearner {
    private let restForce: Vec3
    private let up: Vec3
    private var lastTime: Double?
    private var smoothed = Vec3.zero
    private var sum = Vec3.zero
    private var magnitudes = 0.0
    private var duration = 0.0

    public init(restForce: Vec3) {
        self.restForce = restForce
        up = normalize(restForce)
    }

    public var progress: Double { min(duration, 1) }

    /// Liefert die Richtung, sobald 1 s mit mehr als 0,1 G zusammengekommen ist.
    public mutating func add(_ sample: MotionSample) throws -> Vec3? {
        defer { lastTime = sample.time }
        guard let lastTime, sample.time > lastTime, sample.time - lastTime < 0.5 else { return nil }
        let dt = sample.time - lastTime
        let force = sample.feltForce - restForce
        let level = force - dot(force, up) * up
        // Vibrationen glätten (2 Hz), sonst überdecken sie das sanfte Anfahren.
        smoothed += (level - smoothed) * (1 - exp(-2 * .pi * 2 * dt))
        let magnitude = length(smoothed)
        guard magnitude > 0.1 else { return nil }
        sum += smoothed * dt
        magnitudes += magnitude * dt
        duration += dt
        guard duration >= 1 else { return nil }
        guard length(sum) / magnitudes >= 0.98 else { throw CalibrationError.directionUnclear }
        return normalize(sum)
    }
}
