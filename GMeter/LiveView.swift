import GMeterCore
import SwiftUI

struct LiveView: View {
    @Environment(MeasurementModel.self) private var model
    @State private var isCalibrating = false
    @State private var isConfirmingSafety = false
    /// Gilt bis zum nächsten App-Start.
    @State private var hasConfirmedSafety = false

    var body: some View {
        @Bindable var model = model
        ScrollView {
            VStack(spacing: 12) {
                header
                Picker("Modus", selection: $model.mode) {
                    ForEach(RideMode.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .disabled(model.state != .idle)
                MessageBanner()
                if !model.isSensorAvailable {
                    ContentUnavailableView("Kein Bewegungssensor", systemImage: "sensor.fill",
                                           description: Text("Dieses Gerät liefert keine Bewegungsdaten."))
                } else if model.calibration == nil {
                    ContentUnavailableView {
                        Label("Erst die Montage nullen", systemImage: "scope")
                    } description: {
                        Text("GMeter muss wissen, wie das Handy im Fahrzeug sitzt.")
                    } actions: {
                        Button("Montage nullen") { isCalibrating = true }.buttonStyle(.borderedProminent)
                    }
                    .padding(.vertical, 60)
                } else {
                    GForceCircle(current: model.current, peaks: model.livePeaks)
                        .containerRelativeFrame(.vertical) { height, _ in min(300, height * 0.45) }
                    values
                }
            }
            .padding(.horizontal)
        }
        .safeAreaInset(edge: .bottom) { controls }
        // Darüber passen Kreis, Werte und Knöpfe nicht mehr zusammen auf den Bildschirm.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .sheet(isPresented: $isCalibrating) { CalibrationView() }
        .alert("Handy sicher fixiert?", isPresented: $isConfirmingSafety) {
            Button("Ja, Aufnahme starten") {
                hasConfirmedSafety = true
                model.startRecording()
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Ein loses Handy wird bei starken G-Kräften zum Geschoss. Bediene GMeter nur im Stand oder als Beifahrer und beachte die Regeln von Strecke oder Park.")
        }
    }

    private var header: some View {
        HStack {
            Text("GMeter").font(.title2.bold())
            if model.isDemo { DemoBadge() }
            Spacer()
            switch model.state {
            case .recording: Label(durationText(model.elapsed), systemImage: "record.circle.fill").foregroundStyle(.red)
            case .paused: Label(durationText(model.elapsed), systemImage: "pause.circle.fill").foregroundStyle(.orange)
            case .busy: ProgressView()
            case .idle: EmptyView()
            }
        }
        .font(.title3.monospacedDigit())
        .padding(.top, 8)
    }

    private var values: some View {
        let now = model.current, peak = model.livePeaks
        let vertical = abs(peak.verticalMax) >= abs(peak.verticalMin) ? peak.verticalMax : peak.verticalMin
        return Grid(horizontalSpacing: 12, verticalSpacing: 8) {
            GridRow {
                Text("in G").gridColumnAlignment(.leading)
                Text("")
                Text("Jetzt").gridColumnAlignment(.trailing)
                Text("Peak").gridColumnAlignment(.trailing)
            }
            .font(.caption).foregroundStyle(.secondary)
            row("Beschleunigen", max(0, now.longitudinal), peak.accelerating, .accelerating)
            row("Bremsen", max(0, -now.longitudinal), peak.braking, .braking)
            row("Links", max(0, -now.lateral), peak.left, .turnLeft)
            row("Rechts", max(0, now.lateral), peak.right, .turnRight)
            row("Vertikal", now.vertical, vertical, .vertical, signed: true)
        }
    }

    private func row(_ name: String, _ value: Double, _ peak: Double, _ color: Color, signed: Bool = false) -> some View {
        // VoiceOver liest je Zeile nur den Namen samt Werten, sonst käme jede Spalte einzeln.
        GridRow {
            Text(name).lineLimit(1).fixedSize()
                .accessibilityValue("\(gText(value, signed: signed)) G, Peak \(gText(peak, signed: signed)) G")
            GeometryReader { box in
                let full = max(1.5, abs(peak), abs(value))
                ZStack(alignment: .leading) {
                    Capsule().fill(.quaternary)
                    Capsule().fill(color).frame(width: box.size.width * min(1, abs(value) / full))
                    Rectangle().fill(.primary).frame(width: 2)
                        .offset(x: min(box.size.width - 2, box.size.width * abs(peak) / full))
                }
            }
            .frame(height: 12)
            .accessibilityHidden(true)
            number(gText(value, signed: signed)).bold()
            number(gText(peak, signed: signed)).foregroundStyle(.secondary)
        }
    }

    /// Feste Breite, damit die Balken nicht mit den Zahlen springen.
    private func number(_ text: String) -> some View {
        Text("+0,00").lineLimit(1).fixedSize().hidden()
            .overlay(alignment: .trailing) { Text(text).fixedSize() }
            .font(.title3.monospacedDigit())
            .accessibilityHidden(true)
    }

    private var controls: some View {
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                switch model.state {
                case .idle, .busy:
                    Button {
                        if hasConfirmedSafety { model.startRecording() } else { isConfirmingSafety = true }
                    } label: { Label("Start", systemImage: "record.circle").frame(maxWidth: .infinity) }
                        .tint(.red)
                        .disabled(model.state == .busy || model.calibration == nil || !model.isSensorAvailable)
                case .recording, .paused:
                    if model.state == .recording {
                        Button { model.pause() } label: { Label("Pause", systemImage: "pause.fill").frame(maxWidth: .infinity) }
                            .tint(.orange)
                    } else {
                        Button { model.resume() } label: { Label("Weiter", systemImage: "play.fill").frame(maxWidth: .infinity) }
                            .tint(.green)
                    }
                    Button { model.stopRecording() } label: { Label("Stopp", systemImage: "stop.fill").frame(maxWidth: .infinity) }
                        .tint(.red)
                }
                Button { model.resetPeaks() } label: { Label("Peaks", systemImage: "arrow.counterclockwise") }
                    .buttonStyle(.bordered)
                    .accessibilityLabel("Peaks zurücksetzen")
                    .disabled(model.calibration == nil)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            Label("Handy sicher fixieren. Nicht während der Fahrt bedienen. Erst stoppen, dann abnehmen.", systemImage: "exclamationmark.triangle.fill")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
    }
}
