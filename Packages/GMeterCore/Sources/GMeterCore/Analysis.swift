import Foundation
import simd

/// Ab diesem Zeitabstand gelten Messwerte als getrennte Abschnitte.
public let gapThreshold = 0.5

public struct TimedAxes: Equatable, Sendable {
    public var time: Double
    public var axes: AxisValues

    public init(time: Double, axes: AxisValues) {
        self.time = time
        self.axes = axes
    }

    var isFinite: Bool {
        time.isFinite && axes.longitudinal.isFinite && axes.lateral.isFinite && axes.vertical.isFinite
    }
}

extension AxisValues {
    // Reihenfolge überall: längs, quer, vertikal.
    init(_ v: Vec3) { self.init(longitudinal: v.x, lateral: v.y, vertical: v.z) }
    var vector: Vec3 { Vec3(longitudinal, lateral, vertical) }
}

/// Tiefpass erster Ordnung, nur für Anzeige und Kurven.
public struct LowPassFilter {
    private let cutoffHz: Double
    private var last: (time: Double, value: Vec3)?

    public init(cutoffHz: Double = 5) { self.cutoffHz = cutoffHz }

    public mutating func add(_ v: TimedAxes) -> AxisValues {
        guard v.isFinite else { return last.map { AxisValues($0.value) } ?? AxisValues() }
        var value = v.axes.vector
        if let last {
            let dt = v.time - last.time
            if dt <= 0 { return AxisValues(last.value) }
            if dt <= gapThreshold {
                value = last.value + (value - last.value) * (1 - exp(-2 * .pi * cutoffHz * dt))
            }
        }
        last = (v.time, value)
        return AxisValues(value)
    }
}

/// Größte Werte je Richtung in G. Alle Richtungen sind Beträge, nur Vertikal behält sein Vorzeichen.
public struct DirectionValues: Codable, Equatable, Sendable {
    public var accelerating = 0.0
    public var braking = 0.0
    public var left = 0.0
    public var right = 0.0
    public var verticalMax = 0.0
    public var verticalMin = 0.0
    /// Größtes Gesamt-G eines Augenblicks. `nil` ohne Messwerte und bei Sessions aus älteren Versionen.
    public var combined: Double?

    public init() {}
}

public struct SessionSummary: Codable, Equatable, Sendable {
    /// Gemessene Zeit ohne Lücken in Sekunden.
    public var duration = 0.0
    public var sampleCount = 0
    /// Spitzenwerte der Rohdaten, einzelne Ausreißer entfernt.
    public var peak = DirectionValues()
    /// Höchstes Mittel über 0,5 s.
    public var held = DirectionValues()
    /// Gesetzt, wenn das Handy offenbar aus der Halterung genommen wurde oder verrutscht ist.
    public var mountMoved: MountMovement?

    public init() {}
}

public struct MountMovement: Codable, Equatable, Sendable {
    /// Beginn in Sekunden ab Aufnahmestart.
    public var time: Double
    /// `true`: Die Lage stimmte später wieder, alles wird gewertet.
    /// `false`: Werte ab `time` zählen nicht für die größten Werte.
    public var returned: Bool
}

/// Berechnet die Zusammenfassung fortlaufend aus Rohwerten.
public struct SessionAnalyzer {
    private static let heldWindow = 0.5

    private struct Extremes {
        private var bounds: (low: Vec3, high: Vec3)?
        private var combined: Double?

        mutating func add(_ v: Vec3) {
            combined = max(combined ?? 0, AxisValues(v).combined)
            bounds = bounds.map { (simd_min($0.low, v), simd_max($0.high, v)) } ?? (v, v)
        }

        var values: DirectionValues {
            var d = DirectionValues()
            guard let (low, high) = bounds else { return d }
            d.accelerating = max(0, high.x)
            d.braking = max(0, -low.x)
            d.right = max(0, high.y)
            d.left = max(0, -low.y)
            d.verticalMax = high.z
            d.verticalMin = low.z
            d.combined = combined
            return d
        }
    }

    private var duration = 0.0
    private var count = 0
    private var peak = Extremes()
    private var held = Extremes()
    private var segmentStart = 0.0
    private var lastTime: Double?
    private var window: [(time: Double, value: Vec3)] = []
    private var windowSum = Vec3.zero

    public init() {}

    public mutating func add(_ v: TimedAxes) {
        guard v.isFinite else { return }
        let value = v.axes.vector
        var dt = 0.0
        if let lastTime {
            dt = v.time - lastTime
            guard dt > 0 else { return }
        }
        if lastTime == nil || dt > gapThreshold {
            window.removeAll(keepingCapacity: true)
            windowSum = .zero
            segmentStart = v.time
            dt = 0
        }
        lastTime = v.time
        duration += dt
        count += 1

        window.append((v.time, value))
        windowSum += value
        // Das Fenster hält höchstens rund 50 Werte, removeFirst ist hier billig.
        while v.time - window[0].time >= Self.heldWindow - 1e-6 {
            windowSum -= window.removeFirst().value
        }
        if v.time - segmentStart + dt >= Self.heldWindow - 1e-6 {
            held.add(windowSum / Double(window.count))
        }
        if window.count >= 3 {
            let a = window[window.count - 3].value, b = window[window.count - 2].value
            peak.add(simd_max(simd_min(a, b), simd_min(simd_max(a, b), value)))
        }
    }

    public var summary: SessionSummary {
        var s = SessionSummary()
        s.duration = duration
        s.sampleCount = count
        s.peak = peak.values
        s.held = held.values
        return s
    }
}

public struct ChartPoint: Equatable, Sendable {
    public var time: Double
    public var value: Double
    /// Fortlaufende Nummer des Abschnitts zwischen zwei Lücken.
    public var segment: Int

    public init(time: Double, value: Double, segment: Int) {
        self.time = time
        self.value = value
        self.segment = segment
    }
}

/// Dünnt zeitlich sortierte Punkte aus und behält je Gruppe Minimum und Maximum.
public func decimate(_ points: [ChartPoint], maxPoints: Int) -> [ChartPoint] {
    guard points.count > maxPoints else { return points }
    let segments = 1 + zip(points, points.dropFirst()).reduce(0) { $0 + ($1.0.segment != $1.1.segment ? 1 : 0) }
    let groups = max(1, maxPoints / 2 - segments)
    let size = (points.count + groups - 1) / groups

    var out: [ChartPoint] = []
    var start = 0
    while start < points.count {
        var low = start, high = start, end = start + 1
        while end < points.count, end - start < size, points[end].segment == points[start].segment {
            if points[end].value < points[low].value { low = end }
            if points[end].value > points[high].value { high = end }
            end += 1
        }
        out.append(points[min(low, high)])
        if low != high { out.append(points[max(low, high)]) }
        start = end
    }
    return out
}
