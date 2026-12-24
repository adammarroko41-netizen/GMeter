import GMeterCore
import SwiftUI

struct SessionsView: View {
    @Environment(MeasurementModel.self) private var model
    @State private var toDelete: SessionMeta?

    var body: some View {
        NavigationStack {
            List(model.sessions) { meta in
                NavigationLink(value: meta.id) { SessionRow(meta: meta) }
                    .swipeActions {
                        // Ohne `role: .destructive`, sonst verschwindet die Zeile schon vor der Rückfrage.
                        Button("Löschen", systemImage: "trash") { toDelete = meta }.tint(.red)
                    }
            }
            .overlay {
                if model.sessions.isEmpty {
                    ContentUnavailableView("Noch keine Sessions", systemImage: "waveform.path.ecg",
                                           description: Text("Starte im Tab „Live“ eine Aufnahme."))
                }
            }
            .safeAreaInset(edge: .bottom) { MessageBanner().padding() }
            .navigationTitle("Sessions")
            .navigationDestination(for: UUID.self) { id in
                if let meta = model.sessions.first(where: { $0.id == id }) { SessionDetailView(meta: meta) }
            }
            .alert("Session löschen?", isPresented: .init(get: { toDelete != nil }, set: { if !$0 { toDelete = nil } }),
                   presenting: toDelete) { meta in
                Button("Löschen", role: .destructive) { model.delete(meta) }
                Button("Abbrechen", role: .cancel) {}
            } message: { _ in
                Text("Die Aufnahme lässt sich danach nicht wiederherstellen.")
            }
        }
    }
}

private struct SessionRow: View {
    var meta: SessionMeta

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Label(meta.mode.title, systemImage: meta.mode.symbol).font(.headline)
                if meta.origin == .demo { DemoBadge() }
                Spacer()
                Text(durationText(meta.summary.duration)).monospacedDigit().foregroundStyle(.secondary)
            }
            Text(meta.date.formatted(date: .abbreviated, time: .shortened)).font(.subheadline).foregroundStyle(.secondary)
            HStack(spacing: 14) {
                value("arrow.up", "Beschleunigen", meta.summary.peak.accelerating, .accelerating)
                value("arrow.down", "Bremsen", meta.summary.peak.braking, .braking)
                value("arrow.left", "Links", meta.summary.peak.left, .turnLeft)
                value("arrow.right", "Rechts", meta.summary.peak.right, .turnRight)
            }
            .font(.subheadline.monospacedDigit())
            Group {
                if meta.status == .recovered { Label("Wiederhergestellt", systemImage: "bandage") }
                if meta.status == .recording { Label("Nicht abgeschlossen, Speicher freigeben", systemImage: "externaldrive.badge.exclamationmark") }
                if meta.summary.mountMoved != nil { Label("Handy bewegt", systemImage: "exclamationmark.triangle") }
            }
            .font(.caption).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private func value(_ symbol: String, _ name: String, _ g: Double, _ color: Color) -> some View {
        HStack(spacing: 3) {
            Image(systemName: symbol).foregroundStyle(color).accessibilityLabel(name)
            Text(gText(g))
        }
    }
}
