import XCTest
@testable import GMeterCore

final class AnalysisTests: XCTestCase {
    /// Querwerte mit fester Rate.
    private func lateral(_ values: [Double], start: Double = 0, rate: Double = 100) -> [TimedAxes] {
        values.enumerated().map { TimedAxes(time: start + Double($0) / rate, axes: AxisValues(lateral: $1)) }
    }

    private func summary(_ values: [TimedAxes]) -> SessionSummary {
        var analyzer = SessionAnalyzer()
        values.forEach { analyzer.add($0) }
        return analyzer.summary
    }

    private func rest(_ n: Int) -> [Double] { Array(repeating: 0, count: n) }

    func testSingleOutlierIsIgnored() {
        XCTAssertEqual(summary(lateral(rest(50) + [5] + rest(50))).peak.right, 0)
    }

    func testRealPeakSurvives() {
        XCTAssertEqual(summary(lateral(rest(50) + [1.4, 1.4, 1.4] + rest(50))).peak.right, 1.4)
    }

    func testHeldValueIsNotDrivenByCurbs() {
        let curve = Array(repeating: 1.1, count: 100)
        let s = summary(lateral(curve + [2.5, 2.5, 2.5] + curve))
        XCTAssertEqual(s.peak.right, 2.5)
        XCTAssertGreaterThanOrEqual(s.held.right, 1.1)
        XCTAssertLessThan(s.held.right, 1.25)
    }

    func testShortLoadIsNotHeld() {
        let s = summary(lateral(rest(100) + Array(repeating: 1.1, count: 30) + rest(100)))
        XCTAssertEqual(s.held.right, 0.66, accuracy: 0.03)
    }

    func testDirectionsAreSeparate() {
        let s = summary((0..<100).map { TimedAxes(time: Double($0) / 100, axes: AxisValues(longitudinal: -1)) })
        XCTAssertEqual(s.peak.braking, 1)
        XCTAssertEqual(s.held.braking, 1, accuracy: 1e-9)
        XCTAssertEqual([s.peak.accelerating, s.peak.left, s.peak.right, s.held.accelerating], [0, 0, 0, 0])
    }

    func testCombinedAddsBrakingAndTurning() throws {
        XCTAssertEqual(AxisValues(longitudinal: -0.8, lateral: 0.6, vertical: 3).combined, 1, accuracy: 1e-9)
        let s = summary((0..<100).map {
            TimedAxes(time: Double($0) / 100, axes: AxisValues(longitudinal: -0.8, lateral: 0.6, vertical: 3))
        })
        XCTAssertEqual(try XCTUnwrap(s.peak.combined), 1, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(s.held.combined), 1, accuracy: 1e-9)
    }

    func testCombinedUsesTheSameMoment() throws {
        // Erst bremsen, dann Kurve: nie beides zugleich.
        let s = summary((0..<200).map {
            TimedAxes(time: Double($0) / 100, axes: $0 < 100 ? AxisValues(longitudinal: -1) : AxisValues(lateral: 1))
        })
        XCTAssertEqual(try XCTUnwrap(s.peak.combined), 1, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(s.held.combined), 1, accuracy: 1e-9)
    }

    func testCombinedIgnoresSingleOutlier() throws {
        XCTAssertEqual(try XCTUnwrap(summary(lateral(rest(50) + [5] + rest(50))).peak.combined), 0)
    }

    func testMetaWithoutCombinedStaysReadable() throws {
        let old = #"{"accelerating":0.5,"braking":1,"left":0,"right":0.8,"verticalMax":0.1,"verticalMin":-0.1}"#
        let d = try JSONDecoder().decode(DirectionValues.self, from: Data(old.utf8))
        XCTAssertEqual(d.braking, 1)
        XCTAssertNil(d.combined)
    }

    func testVerticalMinimumCanStayAboveZero() {
        let s = summary((0..<100).map { TimedAxes(time: Double($0) / 100, axes: AxisValues(vertical: $0 < 50 ? 0.8 : 1.5)) })
        XCTAssertEqual(s.peak.verticalMin, 0.8)
        XCTAssertEqual(s.peak.verticalMax, 1.5)
    }

    func testGapSplitsEverything() {
        let part = Array(repeating: 1.0, count: 30)
        let s = summary(lateral(part) + lateral(part, start: 10.3))
        XCTAssertEqual(s.held.right, 0)
        XCTAssertEqual(s.duration, 0.58, accuracy: 1e-6)
        // Zwei einzelne Werte vor und einer nach der Lücke ergeben keinen gemeinsamen Peak.
        XCTAssertEqual(summary(lateral([1, 1]) + lateral([1], start: 5)).peak.right, 0)
    }

    func testInvalidSamplesAreIgnored() {
        let good = lateral((0..<200).map { sin(Double($0) / 20) })
        var dirty = good
        dirty.insert(TimedAxes(time: good[99].time, axes: AxisValues(lateral: 9)), at: 100)
        dirty.insert(TimedAxes(time: 0.1, axes: AxisValues(lateral: 9)), at: 101)
        dirty.insert(TimedAxes(time: 0.995, axes: AxisValues(lateral: .nan)), at: 102)
        dirty.insert(TimedAxes(time: .infinity, axes: AxisValues(lateral: 9)), at: 103)
        XCTAssertEqual(summary(dirty), summary(good))
    }

    func testEmptySummaryIsZero() {
        XCTAssertEqual(summary([]), SessionSummary())
    }

    func testFilterSmoothsAndConverges() {
        func step(rate: Double, seconds: Double) -> Double {
            var filter = LowPassFilter()
            _ = filter.add(TimedAxes(time: 0, axes: AxisValues()))
            var out = 0.0
            for i in 1...Int((seconds * rate).rounded()) {
                out = filter.add(TimedAxes(time: Double(i) / rate, axes: AxisValues(lateral: 1))).lateral
            }
            return out
        }
        XCTAssertLessThan(step(rate: 100, seconds: 0.01), 0.5)
        XCTAssertGreaterThan(step(rate: 100, seconds: 1), 0.99)
        XCTAssertEqual(step(rate: 100, seconds: 0.1), step(rate: 50, seconds: 0.1), accuracy: 0.05)
    }

    func testFilterRestartsAfterGapAndSkipsInvalid() {
        var filter = LowPassFilter()
        _ = filter.add(TimedAxes(time: 0, axes: AxisValues(lateral: 1)))
        XCTAssertEqual(filter.add(TimedAxes(time: 0.01, axes: AxisValues(lateral: .nan))).lateral, 1)
        XCTAssertEqual(filter.add(TimedAxes(time: 5, axes: AxisValues(lateral: -1))).lateral, -1)
    }

    func testDecimationKeepsExtremes() {
        var points = (0..<100_000).map { ChartPoint(time: Double($0) / 100, value: sin(Double($0) / 500), segment: 0) }
        points[12_345].value = 3
        points[77_777].value = -4
        let out = decimate(points, maxPoints: 600)
        XCTAssertLessThanOrEqual(out.count, 600)
        XCTAssertEqual(out.map(\.value).max(), 3)
        XCTAssertEqual(out.map(\.value).min(), -4)
        XCTAssertEqual(out.map(\.time), out.map(\.time).sorted())
    }

    func testDecimationNeverMixesSegments() {
        let points = (0..<1000).map { ChartPoint(time: Double($0), value: $0 < 503 ? 1 : 2, segment: $0 < 503 ? 0 : 1) }
        let out = decimate(points, maxPoints: 40)
        XCTAssertLessThanOrEqual(out.count, 40)
        XCTAssertEqual(Set(out.map(\.segment)), [0, 1])
        XCTAssertTrue(out.allSatisfy { ($0.segment == 0) == ($0.value == 1) })
        XCTAssertEqual(decimate(Array(points.prefix(10)), maxPoints: 40).count, 10)
    }
}
