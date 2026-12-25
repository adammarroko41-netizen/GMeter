import SwiftUI

@main
struct GMeterApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var model = MeasurementModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            TabView {
                LiveView().tabItem { Label("Live", systemImage: "gauge.with.needle") }
                SessionsView().tabItem { Label("Sessions", systemImage: "list.bullet") }
                SettingsView().tabItem { Label("Einstellungen", systemImage: "gearshape") }
            }
            .environment(model)
            .environment(\.locale, Locale(identifier: "de_DE"))
            .onChange(of: scenePhase, initial: true) { _, phase in model.scenePhaseChanged(phase) }
        }
    }
}
