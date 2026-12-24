import SwiftUI

struct SettingsView: View {
    @Environment(MeasurementModel.self) private var model
    @State private var isCalibrating = false

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                Section {
                    if let date = model.calibration?.date {
                        LabeledContent("Zuletzt genullt", value: date.formatted(date: .abbreviated, time: .shortened))
                    } else {
                        Text("Noch nicht genullt")
                    }
                    Button("Montage nullen") { isCalibrating = true }
                        .disabled(model.state != .idle || !model.isSensorAvailable)
                } header: {
                    Text("Montage")
                } footer: {
                    Text("Gilt, solange das Handy unverändert in der Halterung sitzt.")
                }
                Section {
                    Picker("Abtastrate", selection: $model.sampleRate) {
                        Text("50 Hz").tag(50.0)
                        Text("100 Hz").tag(100.0)
                    }
                    .disabled(model.state != .idle)
                    LabeledContent("Tatsächlich erreicht", value: "\(Int(model.measuredRate.rounded())) Hz")
                    Toggle("Display bei Aufnahme anlassen", isOn: $model.keepAwake)
                } header: {
                    Text("Messung")
                } footer: {
                    Text("Bei gesperrtem Display oder in einer anderen App kann iOS nicht weitermessen. Die Lücke wird in der Aufnahme vermerkt.")
                }
                if model.isDemo {
                    Section { HStack { DemoBadge(); Text("Der Simulator hat keinen Sensor. Alle Werte sind erfunden.") } }
                }
            }
            .navigationTitle("Einstellungen")
        }
        .sheet(isPresented: $isCalibrating) { CalibrationView() }
    }
}
