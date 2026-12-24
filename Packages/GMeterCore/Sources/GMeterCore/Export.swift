import Foundation

public enum ExportFormat: String, CaseIterable, Sendable { case csv, json }

/// Sechs Nachkommastellen, immer mit Punkt, unabhängig von der Ländereinstellung.
func decimalText(_ value: Double) -> String {
    let scaled = Int64((value * 1_000_000).rounded())
    let digits = String(scaled.magnitude % 1_000_000)
    return (scaled < 0 ? "-" : "") + String(scaled.magnitude / 1_000_000) + "."
        + String(repeating: "0", count: 6 - digits.count) + digits
}

private let columns = [
    "time_s",
    "long_g", "lat_g", "vert_g",
    "long_filtered_g", "lat_filtered_g", "vert_filtered_g",
    "long_ios_g", "lat_ios_g", "vert_ios_g",
    "user_x_g", "user_y_g", "user_z_g",
    "gravity_x_g", "gravity_y_g", "gravity_z_g",
]

/// Schreibt die Session als Datei in `directory`. Der Aufrufer räumt sie weg.
public func exportSession(_ meta: SessionMeta, samples: [MotionSample], format: ExportFormat,
                          to directory: URL) throws -> URL {
    let url = directory.appendingPathComponent(fileName(meta, format))
    try Data().write(to: url)
    let file = try FileHandle(forWritingTo: url)
    defer { try? file.close() }

    var text: String
    switch format {
    case .csv:
        text = (["time_s", "origin"] + columns.dropFirst()).joined(separator: ",") + "\n"
    case .json:
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = .sortedKeys
        text = "{\"meta\":" + String(decoding: try encoder.encode(meta), as: UTF8.self) + ",\"samples\":["
    }

    var filter = LowPassFilter()
    for (index, s) in samples.enumerated() {
        let raw = meta.calibration.axes(s, mode: meta.mode)
        let groups = [raw.vector, filter.add(TimedAxes(time: s.time, axes: raw)).vector,
                      meta.calibration.compensatedAxes(s).vector, s.userAcceleration, s.gravity]
        let values = [decimalText(s.time)] + groups.flatMap { [decimalText($0.x), decimalText($0.y), decimalText($0.z)] }
        switch format {
        case .csv:
            text += values[0] + "," + meta.origin.rawValue + "," + values.dropFirst().joined(separator: ",") + "\n"
        case .json:
            text += (index == 0 ? "\n{" : ",\n{")
                + zip(columns, values).map { "\"\($0)\":\($1)" }.joined(separator: ",") + "}"
        }
        // Blockweise schreiben, damit lange Aufnahmen nicht komplett als Text im Speicher liegen.
        if text.utf8.count > 1 << 20 {
            try file.write(contentsOf: Data(text.utf8))
            text = ""
        }
    }
    if format == .json { text += "\n]}\n" }
    try file.write(contentsOf: Data(text.utf8))
    return url
}

private func fileName(_ meta: SessionMeta, _ format: ExportFormat) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss"
    let mode = switch meta.mode {
    case .car: "auto"
    case .coaster: "achterbahn"
    case .other: "sonstiges"
    }
    return "GMeter_\(formatter.string(from: meta.date))_\(mode)\(meta.origin == .demo ? "_DEMO" : "").\(format.rawValue)"
}
