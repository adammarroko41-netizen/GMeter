import GMeterCore
import SwiftUI

extension RideMode {
    var title: String {
        switch self {
        case .car: "Auto"
        case .coaster: "Achterbahn"
        case .other: "Sonstiges"
        }
    }

    var symbol: String {
        switch self {
        case .car: "car.fill"
        case .coaster: "point.topleft.down.to.point.bottomright.curvepath.fill"
        case .other: "gauge.with.needle"
        }
    }
}

extension DeviceSide {
    var title: String {
        switch self {
        case .back: "Rückseite"
        case .display: "Display"
        case .top: "Oberkante"
        case .bottom: "Unterkante"
        case .left: "Linke Kante"
        case .right: "Rechte Kante"
        }
    }
}

extension CalibrationError: @retroactive LocalizedError {
    public var errorDescription: String? {
        switch self {
        case .tooFewSamples: "Zu wenige Messwerte. Versuch es noch einmal."
        case .notStill: "Zu viel Bewegung. Stell das Auto ab und versuch es noch einmal."
        case .sideTooVertical: "Diese Seite zeigt nach oben oder unten. Wähl die Seite, die nach vorn zeigt."
        case .directionUnclear: "Richtung nicht eindeutig. Fahr geradeaus an und versuch es noch einmal."
        }
    }
}

extension Color {
    static let accelerating = Color.green
    static let braking = Color.red
    static let turnLeft = Color.orange
    static let turnRight = Color.blue
    static let vertical = Color.purple
}

func gText(_ value: Double, signed: Bool = false) -> String {
    // Auf 0 runden, damit nie „−0,00“ erscheint.
    let rounded = (value * 100).rounded() / 100 + 0
    return rounded.formatted(.number.precision(.fractionLength(2)).sign(strategy: signed ? .always(includingZero: false) : .automatic))
}

func durationText(_ seconds: Double) -> String {
    Duration.seconds(seconds.rounded(.down)).formatted(.time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond))
}

struct DemoBadge: View {
    var body: some View {
        Text("DEMO").font(.caption.bold()).padding(.horizontal, 8).padding(.vertical, 3)
            .background(.yellow, in: .capsule).foregroundStyle(.black)
            .accessibilityLabel("Demo-Daten, keine echte Messung")
    }
}

struct MessageBanner: View {
    @Environment(MeasurementModel.self) private var model

    var body: some View {
        if let text = model.message {
            HStack(alignment: .top) {
                Text(text).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
                Button("Hinweis schließen", systemImage: "xmark") { model.message = nil }.labelStyle(.iconOnly)
            }
            .padding(10)
            .background(.regularMaterial, in: .rect(cornerRadius: 10))
        }
    }
}
