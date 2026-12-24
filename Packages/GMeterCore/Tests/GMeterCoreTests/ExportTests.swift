import XCTest
@testable import GMeterCore

final class ExportTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDown() { try? FileManager.default.removeItem(at: directory) }

    private func meta(origin: SampleOrigin = .sensor) throws -> SessionMeta {
        let date = try XCTUnwrap(Calendar(identifier: .gregorian).date(
            from: DateComponents(year: 2026, month: 12, day: 25, hour: 14, minute: 30, second: 5)))
        return SessionMeta(id: UUID(), date: date, mode: .car, origin: origin, sampleRate: 100,
                           calibration: try Mount.upright.calibration(), status: .complete, summary: SessionSummary())
    }

    private let samples = (0..<50).map { Mount.upright.sample(time: Double($0) / 100, forward: 0.5, right: -1.25) }

    private func csvLines(origin: SampleOrigin = .sensor) throws -> [String] {
        let url = try exportSession(try meta(origin: origin), samples: samples, format: .csv, to: directory)
        return try String(contentsOf: url, encoding: .utf8).split(separator: "\n").map(String.init)
    }

    func testCSVHeaderAndRows() throws {
        let lines = try csvLines()
        XCTAssertEqual(lines.count, 51)
        XCTAssertEqual(lines[0], "time_s,origin,long_g,lat_g,vert_g,long_filtered_g,lat_filtered_g,vert_filtered_g,long_ios_g,lat_ios_g,vert_ios_g,user_x_g,user_y_g,user_z_g,gravity_x_g,gravity_y_g,gravity_z_g")
        XCTAssertEqual(lines[2], "0.010000,sensor,0.500000,-1.250000,0.000000,0.500000,-1.250000,0.000000,0.500000,-1.250000,0.000000,1.250000,0.000000,0.500000,0.000000,-1.000000,0.000000")
    }

    func testCSVUsesDecimalPoint() throws {
        let lines = try csvLines()
        XCTAssertTrue(lines.allSatisfy { $0.split(separator: ",", omittingEmptySubsequences: false).count == 17 })
        XCTAssertEqual(decimalText(-0.0000004), "0.000000")
        XCTAssertEqual(decimalText(-0.05), "-0.050000")
        XCTAssertEqual(decimalText(12.3456789), "12.345679")
    }

    func testJSONRoundTrip() throws {
        struct File: Decodable { var meta: SessionMeta; var samples: [[String: Double]] }
        let meta = try meta()
        let url = try exportSession(meta, samples: samples, format: .json, to: directory)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let file = try decoder.decode(File.self, from: Data(contentsOf: url))
        XCTAssertEqual(file.meta, meta)
        XCTAssertEqual(file.samples.count, 50)
        XCTAssertEqual(file.samples[0].count, 16)
        XCTAssertEqual(file.samples[0]["lat_g"], -1.25)
    }

    func testEmptySessionExports() throws {
        for format in ExportFormat.allCases {
            let url = try exportSession(try meta(), samples: [], format: format, to: directory)
            if format == .json { XCTAssertNoThrow(try JSONSerialization.jsonObject(with: Data(contentsOf: url))) }
        }
    }

    func testDemoIsMarked() throws {
        let plain = try exportSession(try meta(), samples: samples, format: .csv, to: directory)
        let demo = try exportSession(try meta(origin: .demo), samples: samples, format: .csv, to: directory)
        XCTAssertEqual(plain.lastPathComponent, "GMeter_2026-12-25_14-30-05_auto.csv")
        XCTAssertEqual(demo.lastPathComponent, "GMeter_2026-12-25_14-30-05_auto_DEMO.csv")
        XCTAssertTrue(try csvLines(origin: .demo).dropFirst().allSatisfy { $0.contains(",demo,") })
    }
}
