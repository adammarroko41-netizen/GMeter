import simd

/// Vektor in Gerätekoordinaten (x rechts, y oben, z aus dem Display heraus), Einheit G.
public typealias Vec3 = SIMD3<Double>

public let standardGravity = 9.80665

public func gToMetersPerSecondSquared(_ g: Double) -> Double { g * standardGravity }
public func metersPerSecondSquaredToG(_ a: Double) -> Double { a / standardGravity }

/// Ein Rohwert, wie CoreMotion ihn liefert.
public struct MotionSample: Equatable, Sendable {
    public var time: Double
    public var userAcceleration: Vec3
    public var gravity: Vec3

    public init(time: Double, userAcceleration: Vec3, gravity: Vec3) {
        self.time = time
        self.userAcceleration = userAcceleration
        self.gravity = gravity
    }

    /// Spürbare Kraft: im Stand 1 G nach oben, im freien Fall 0.
    /// CoreMotion liefert `Schwerkraft − Bewegungsbeschleunigung`, daher das Minus.
    public var feltForce: Vec3 { -(gravity + userAcceleration) }
}

/// Gas, Rechtskurve und Kompression sind positiv.
public struct AxisValues: Codable, Equatable, Sendable {
    public var longitudinal: Double
    public var lateral: Double
    public var vertical: Double

    public init(longitudinal: Double = 0, lateral: Double = 0, vertical: Double = 0) {
        self.longitudinal = longitudinal
        self.lateral = lateral
        self.vertical = vertical
    }

    /// Gesamt-G: Gas oder Bremse und Kurve zusammen, ohne Vertikal.
    public var combined: Double { (longitudinal * longitudinal + lateral * lateral).squareRoot() }
}

public enum RideMode: String, Codable, CaseIterable, Sendable {
    case car, coaster, other
}
