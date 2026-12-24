import GMeterCore
import SwiftUI

/// „Montage nullen“: erst der Stand, dann die Fahrtrichtung.
struct CalibrationView: View {
    private enum Step { case intro, measuring, direction, learning, done }

    @Environment(MeasurementModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.intro
    @State private var restForce = Vec3.zero
    @State private var side = DeviceSide.back
    @State private var errorText: String?
    @State private var work: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Form {
                if model.isDemo { Section { HStack { DemoBadge(); Text("Simulierte Montage: Rückseite nach vorn") } } }
                if let errorText {
                    Section { Label(errorText, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red) }
                }
                content
            }
            .navigationTitle("Montage nullen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }.disabled(step == .done)
                }
            }
        }
        .sensoryFeedback(.success, trigger: step) { (_: Step, new: Step) -> Bool in new == .direction || new == .done }
        .sensoryFeedback(.error, trigger: errorText) { (_: String?, new: String?) -> Bool in new != nil }
        .onDisappear {
            work?.cancel()
            model.cancelCapture()
        }
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .intro:
            Section("Schritt 1 von 2: Stand") {
                Label("Handy fest in die Halterung setzen", systemImage: "iphone.gen3")
                Label("Auf ebener Fläche anhalten", systemImage: "parkingsign")
                Label("Handy nicht berühren, bis die Messung fertig ist", systemImage: "hand.raised")
                Button("Nullpunkt messen", action: measure).bold()
            }
        case .measuring:
            Section("Schritt 1 von 2: Stand") {
                ProgressView(value: model.captureProgress) { Text("Nicht bewegen …") }
            }
        case .direction:
            Section {
                Picker("Zeigt nach vorn", selection: $side) {
                    ForEach(DeviceSide.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                Button("Mit dieser Seite speichern") {
                    finish { try Calibration(restForce: restForce, side: side, date: .now) }
                }.bold()
            } header: {
                Text("Schritt 2 von 2: Fahrtrichtung")
            } footer: {
                Text("Steht das Handy aufrecht und du schaust auf das Display, zeigt die Rückseite nach vorn.")
            }
            Section {
                Button("Durch Anfahren lernen", action: learn)
            } header: {
                Text("Oder")
            } footer: {
                Text("Genauer bei schräger Montage. Im Stand antippen, dann geradeaus vorwärts anfahren. Eine Vibration meldet das Ende.")
            }
        case .learning:
            Section {
                ProgressView(value: model.captureProgress) { Text("Jetzt geradeaus vorwärts anfahren …") }
            } header: {
                Text("Schritt 2 von 2: Fahrtrichtung")
            } footer: {
                Text("Schau auf die Straße. Die Messung endet von selbst.")
            }
        case .done:
            Section {
                Label("Montage gespeichert", systemImage: "checkmark.circle.fill").foregroundStyle(.green).font(.headline)
                Text("Nach jedem Verrutschen oder Umsetzen des Handys neu nullen.")
                Button("Fertig") { dismiss() }.bold()
            }
        }
    }

    private func measure() {
        run(.measuring, fallback: .intro) {
            restForce = try await model.measureRest()
            step = .direction
        }
    }

    private func learn() {
        run(.learning, fallback: .direction) {
            let forward = try await model.learnForward(restForce: restForce)
            finish { try Calibration(restForce: restForce, forwardHint: forward, date: .now) }
        }
    }

    private func run(_ running: Step, fallback: Step, _ action: @escaping () async throws -> Void) {
        errorText = nil
        step = running
        work = Task {
            do { try await action() } catch {
                step = fallback
                errorText = error is CancellationError ? "Messung abgebrochen." : error.localizedDescription
            }
        }
    }

    private func finish(_ make: () throws -> Calibration) {
        do {
            model.saveCalibration(try make())
            errorText = nil
            step = .done
        } catch {
            errorText = error.localizedDescription
        }
    }
}
