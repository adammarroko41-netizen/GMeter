import GMeterCore
import SwiftUI

/// Direkt nach dem Stopp: die gehaltenen Bestwerte, damit ein Schlag vom Curb nicht als Rekord erscheint.
struct ResultView: View {
    var meta: SessionMeta

    @Environment(MeasurementModel.self) private var model
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        let held = meta.summary.held
        let isLandscape = height == .compact
        let content = isLandscape ? AnyLayout(HStackLayout(spacing: 32)) : AnyLayout(VStackLayout(spacing: 20))
        let buttons = isLandscape ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 12))
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    HStack {
                        Text("\(meta.mode.title) · \(durationText(meta.summary.duration))").foregroundStyle(.secondary)
                        if meta.origin == .demo { DemoBadge() }
                    }
                    MessageBanner()
                    if let moved = meta.summary.mountMoved {
                        Label(moved.returned ? "Das Handy war zeitweise gekippt. Die Werte können falsch sein."
                            : "Handy verrutscht oder abgenommen. Spätere Werte zählen nicht mit.", systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                    }
                    content {
                        VStack(spacing: 0) {
                            Text(gText(held.combined ?? 0))
                                .font(.system(size: 88, weight: .bold, design: .rounded).monospacedDigit())
                                .lineLimit(1)
                                .minimumScaleFactor(0.5)
                            Text("G gesamt, gehalten").font(.title3).foregroundStyle(.secondary)
                        }
                        .accessibilityElement(children: .combine)
                        VStack(spacing: 14) {
                            row("Beschleunigen", held.accelerating, .accelerating)
                            row("Bremsen", held.braking, .braking)
                            row("Links", held.left, .turnLeft)
                            row("Rechts", held.right, .turnRight)
                        }
                        .font(.title3)
                        .padding()
                        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
                    }
                }
                .padding()
            }
            .safeAreaInset(edge: .bottom) {
                buttons {
                    NavigationLink { SessionDetailView(meta: meta) } label: {
                        Text("Kurven ansehen").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    Button { model.closeDrive() } label: { Text("Fertig").frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                }
                .padding(.horizontal)
                .padding(.vertical, 10)
                .background(.bar)
            }
            .navigationTitle("Session gespeichert")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func row(_ name: String, _ g: Double, _ color: Color) -> some View {
        HStack {
            Circle().fill(color).frame(width: 10)
            Text(name)
            Spacer()
            Text("\(gText(g)) G").bold().monospacedDigit()
        }
        .accessibilityElement(children: .combine)
    }
}
