import GMeterCore
import SwiftUI

/// Vollbild während der Aufnahme: mit einem Blick lesbar, kaum versehentlich zu bedienen.
struct DriveView: View {
    @Environment(MeasurementModel.self) private var model
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        Group {
            if height == .compact {
                HStack(spacing: 24) {
                    circle
                    VStack(spacing: 8) {
                        status
                        Spacer(minLength: 0)
                        total
                        Spacer(minLength: 0)
                        hints
                        DriveControls()
                    }
                }
                .padding(.vertical, 12)
            } else {
                VStack(spacing: 12) {
                    status
                    total
                    circle.frame(maxHeight: .infinity)
                    hints
                    DriveControls()
                }
                .padding(.vertical)
            }
        }
        .padding(.horizontal)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.black)
        .environment(\.colorScheme, .dark)
        .foregroundStyle(.white)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .statusBarHidden()
        .sensoryFeedback(.success, trigger: model.state) { _, new in new == .busy }
    }

    private var circle: some View { GForceCircle(current: model.current, peaks: model.livePeaks) }

    private var status: some View {
        HStack {
            if model.state == .paused {
                Label("Pause \(durationText(model.elapsed))", systemImage: "pause.circle.fill").foregroundStyle(.orange)
            } else {
                Label(durationText(model.elapsed), systemImage: "record.circle.fill").foregroundStyle(.red)
                    .accessibilityLabel("Aufnahme läuft, \(durationText(model.elapsed))")
            }
            Spacer()
            if model.isDemo { DemoBadge() }
            Text(model.mode.title).foregroundStyle(.secondary)
        }
        .font(.title3.monospacedDigit())
    }

    private var total: some View {
        VStack(spacing: 0) {
            Text(gText(model.current.combined))
                .font(.system(size: 112, weight: .bold, design: .rounded).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .accessibilityLabel("Gesamt \(gText(model.current.combined)) G")
            HStack(spacing: 12) {
                Text("G gesamt · max. \(gText(model.livePeaks.combined ?? 0))")
                    .font(.title3.monospacedDigit()).foregroundStyle(.secondary)
                if model.state == .paused {
                    Button("Zurücksetzen") { model.resetPeaks() }
                        .buttonStyle(.bordered)
                        .accessibilityLabel("Peaks zurücksetzen")
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(minHeight: 44)
        }
    }

    private var hints: some View {
        VStack(spacing: 8) {
            // Der Platz bleibt immer reserviert, damit beim Erscheinen nichts springt.
            Label("Handy verrutscht? Im Stand prüfen", systemImage: "exclamationmark.triangle.fill")
                .font(.headline).foregroundStyle(.orange)
                .opacity(model.isMountMoved ? 1 : 0)
                .accessibilityHidden(!model.isMountMoved)
            MessageBanner()
        }
    }
}

/// Eigene Ansicht, damit neue Messwerte die Knöpfe nicht ständig neu aufbauen.
private struct DriveControls: View {
    @Environment(MeasurementModel.self) private var model

    var body: some View {
        HStack(spacing: 12) {
            if model.state == .busy {
                ProgressView("Speichern …").frame(maxWidth: .infinity)
            } else {
                Button {
                    if model.state == .paused { model.resume() } else { model.pause() }
                } label: {
                    Label(model.state == .paused ? "Weiter" : "Pause",
                          systemImage: model.state == .paused ? "play.fill" : "pause.fill")
                        .padding(.horizontal, 12)
                        .frame(maxWidth: .infinity, minHeight: 60)
                        .background(Color(white: 0.23), in: .capsule)
                }
                HoldButton("Stopp halten", spokenTitle: "Aufnahme stoppen") { model.stopRecording() }
            }
        }
        .font(.title3.bold())
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(minHeight: 60)
    }
}

/// Löst erst nach `seconds` Halten aus. VoiceOver aktiviert ihn wie jeden anderen Knopf.
/// `action` kann doppelt kommen und muss das vertragen.
struct HoldButton: View {
    private let title: String
    private let spokenTitle: String
    private let seconds: Double
    private let action: () -> Void
    /// Setzt sich auch zurück, wenn iOS die Berührung abbricht.
    @GestureState private var isPressing = false
    @State private var pressedAt: Date?

    init(_ title: String, spokenTitle: String, seconds: Double = 1, action: @escaping () -> Void) {
        self.title = title
        self.spokenTitle = spokenTitle
        self.seconds = seconds
        self.action = action
    }

    var body: some View {
        Label(title, systemImage: "stop.fill")
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 60)
            .background {
                GeometryReader { box in
                    ZStack(alignment: .leading) {
                        Color(red: 0.55, green: 0.08, blue: 0.08)
                        Color.red.frame(width: isPressing ? box.size.width : 0)
                            .animation(isPressing ? .linear(duration: seconds) : .easeOut(duration: 0.2), value: isPressing)
                    }
                }
            }
            .clipShape(.capsule)
            .contentShape(.capsule)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .updating($isPressing) { value, pressing, _ in pressing = isNear(value) }
                    .onChanged { if $0.translation == .zero, pressedAt == nil { pressedAt = $0.time } }
                    .onEnded { value in
                        // Falls die App kurz hing und der Timer zu spät dran wäre: Es zählt die echte Haltedauer.
                        if let pressedAt, isNear(value), value.time.timeIntervalSince(pressedAt) >= seconds { action() }
                    }
            )
            .onChange(of: isPressing) { _, pressing in if !pressing { pressedAt = nil } }
            .task(id: isPressing) {
                guard isPressing else { return }
                do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
                action()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spokenTitle)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, action)
    }

    private func isNear(_ value: DragGesture.Value) -> Bool {
        hypot(value.translation.width, value.translation.height) <= 60
    }
}
