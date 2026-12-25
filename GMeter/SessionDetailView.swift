import Charts
import GMeterCore
import SwiftUI

struct SessionDetailView: View {
    private struct Curve: Identifiable, Sendable {
        var id: String
        var color: Color
        var points: [ChartPoint]
        /// Fest für die ganze Session, damit die Skala beim Scrollen nicht springt.
        var range: ClosedRange<Double>
    }

    private struct SharedFile: Identifiable {
        var url: URL
        var id: URL { url }
    }

    var meta: SessionMeta

    @Environment(MeasurementModel.self) private var model
    @State private var curves: [Curve]?
    /// Für Sessions aus Versionen ohne Gesamt-G nachgerechnet.
    @State private var recomputed: SessionSummary?
    @State private var errorText: String?
    /// Sichtbarer Ausschnitt in Sekunden, `nil` zeigt alles.
    @State private var window: Double?
    @State private var position = 0.0
    @State private var selected: Double?
    @State private var isExporting = false
    @State private var shared: SharedFile?

    private var total: Double { max(curves?.first?.points.last?.time ?? 0, 0.1) }
    private var visible: Double { min(window ?? total, total) }

    var body: some View {
        List {
            Section {
                LabeledContent("Datum", value: meta.date.formatted(date: .long, time: .shortened))
                LabeledContent("Dauer", value: durationText(meta.summary.duration))
                LabeledContent("Modus", value: meta.mode.title)
                if meta.origin == .demo { HStack { DemoBadge(); Text("Erfundene Werte") } }
                if let moved = meta.summary.mountMoved {
                    Label(moved.returned
                        ? "Das Handy war ab etwa \(durationText(moved.time)) stark gekippt. Hat es sich in der Halterung bewegt, stimmen die Werte dort nicht."
                        : "Handy ab etwa \(durationText(moved.time)) verrutscht oder abgenommen. Spätere Werte zählen nicht für die größten Werte.",
                        systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                }
                if meta.status == .recovered { Label("Nach einem Abbruch wiederhergestellt", systemImage: "bandage") }
            }
            summary
            chartSection
        }
        .navigationTitle(meta.mode.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Menu {
                Button("Als CSV teilen") { export(.csv) }
                Button("Als JSON teilen") { export(.json) }
            } label: {
                if isExporting { ProgressView() } else { Label("Teilen", systemImage: "square.and.arrow.up") }
            }
            .disabled(isExporting)
        }
        .sheet(item: $shared) { ShareSheet(url: $0.url).presentationDetents([.medium, .large]) }
        .alert("Export fehlgeschlagen", isPresented: .init(get: { errorText != nil && curves != nil }, set: { if !$0 { errorText = nil } })) {
        } message: { Text(errorText ?? "") }
        .task { await load() }
    }

    // MARK: Zusammenfassung

    private var summary: some View {
        Section {
            Grid(alignment: .trailing, horizontalSpacing: 14, verticalSpacing: 10) {
                GridRow {
                    Text("").gridColumnAlignment(.leading)
                    Text("Spitze")
                    Text("Gehalten")
                }
                .font(.caption).foregroundStyle(.secondary)
                GridRow {
                    rowName("Gesamt", .primary)
                    combinedCell(\.peak)
                    combinedCell(\.held)
                }
                .accessibilityElement(children: .combine)
                row("Beschleunigen", \.accelerating, .accelerating)
                row("Bremsen", \.braking, .braking)
                row("Links", \.left, .turnLeft)
                row("Rechts", \.right, .turnRight)
                row("Vertikal max.", \.verticalMax, .vertical, signed: true)
                row("Vertikal min.", \.verticalMin, .vertical, signed: true)
            }
        } header: {
            Text("Größte Werte")
        } footer: {
            Text("Gesamt: Gas oder Bremse und Kurve zusammen. Spitze: kurzer Höchstwert, auch durch Curbs und Vibration. Gehalten: höchstes Mittel über 0,5 s, aussagekräftiger für Kurven und Bremsen."
                + (meta.mode == .coaster ? " Vertikal enthält die Schwerkraft, im Stand 1 G." : ""))
        }
    }

    private func row(_ name: String, _ key: KeyPath<DirectionValues, Double>, _ color: Color, signed: Bool = false) -> some View {
        GridRow {
            rowName(name, color)
            cell(meta.summary.peak[keyPath: key], signed)
            cell(meta.summary.held[keyPath: key], signed)
        }
        .accessibilityElement(children: .combine)
    }

    private func rowName(_ name: String, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 9)
            Text(name)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func combinedCell(_ kind: KeyPath<SessionSummary, DirectionValues>) -> some View {
        if let g = (recomputed ?? meta.summary)[keyPath: kind].combined { cell(g, false) } else { Text("–") }
    }

    private func cell(_ g: Double, _ signed: Bool) -> some View {
        VStack(alignment: .trailing) {
            Text("\(gText(g, signed: signed)) G").bold()
            Text("\(((gToMetersPerSecondSquared(g) * 10).rounded() / 10 + 0).formatted(.number.precision(.fractionLength(1)))) m/s²")
                .font(.caption).foregroundStyle(.secondary)
        }
        .monospacedDigit()
    }

    // MARK: Kurven

    @ViewBuilder private var chartSection: some View {
        Section {
            if let curves {
                if (curves.first?.points.count ?? 0) < 2 {
                    Text("Zu kurz für eine Kurve.").foregroundStyle(.secondary)
                } else {
                    Picker("Ausschnitt", selection: $window) {
                        Text("Alles").tag(Double?.none)
                        Text("60 s").tag(Double?.some(60))
                        Text("10 s").tag(Double?.some(10))
                    }
                    .pickerStyle(.segmented)
                    ForEach(curves) { chart($0) }
                }
            } else if let errorText {
                Label("Messwerte nicht lesbar: \(errorText)", systemImage: "exclamationmark.triangle")
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        } header: {
            Text("Zeitverlauf")
        } footer: {
            Text("Geglättet mit 5 Hz, Zeit ab Start. Antippen zeigt den Wert.")
        }
        .onChange(of: window) {
            // Um den angetippten Zeitpunkt herum vergrößern.
            position = max(0, min(selected.map { $0 - visible / 2 } ?? position, total - visible))
        }
    }

    private func chart(_ curve: Curve) -> some View {
        let points = decimate(slice(curve.points, from: position - visible, to: position + 2 * visible), maxPoints: 1800)
        let marked = selected.flatMap { nearest(curve.points, to: $0) }
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(curve.id).font(.subheadline.bold())
                Spacer()
                if let marked {
                    Text("\(gText(marked.value, signed: true)) G bei \(timeText(marked.time))")
                        .font(.subheadline.monospacedDigit())
                }
            }
            Chart {
                RuleMark(y: .value("Null", 0)).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 0.5))
                ForEach(points, id: \.time) { p in
                    LineMark(x: .value("Zeit", p.time), y: .value("G", p.value), series: .value("Abschnitt", p.segment))
                        .foregroundStyle(curve.color)
                        .lineStyle(StrokeStyle(lineWidth: 1.5))
                }
                if let marked {
                    RuleMark(x: .value("Zeit", marked.time)).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 1))
                    PointMark(x: .value("Zeit", marked.time), y: .value("G", marked.value)).foregroundStyle(curve.color)
                }
            }
            .chartXScale(domain: 0...total)
            .chartYScale(domain: curve.range)
            .chartXAxis {
                AxisMarks(values: .stride(by: timeStep)) { value in
                    AxisGridLine()
                    AxisValueLabel { if let s = value.as(Double.self) { Text(durationText(s)) } }
                }
            }
            .chartYAxis {
                AxisMarks { value in
                    AxisGridLine()
                    // Feste Breite, damit alle drei Zeitachsen genau übereinanderliegen.
                    AxisValueLabel {
                        if let g = value.as(Double.self) {
                            Text(g.formatted(.number.precision(.fractionLength(1)))).frame(width: 30, alignment: .leading)
                        }
                    }
                }
            }
            .chartScrollableAxes(.horizontal)
            .chartXVisibleDomain(length: visible)
            .chartScrollPosition(x: $position)
            .chartGesture { proxy in
                SpatialTapGesture().onEnded { selected = proxy.value(atX: $0.location.x) }
            }
            .frame(height: 150)
            .accessibilityLabel("Zeitverlauf \(curve.id)")
        }
        .padding(.vertical, 4)
    }

    /// Runde Zeitabstände für höchstens fünf Beschriftungen je Ausschnitt.
    private var timeStep: Double {
        [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].first { $0 >= visible / 5 } ?? visible / 5
    }

    private func timeText(_ seconds: Double) -> String {
        Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond(padMinuteToLength: 1, fractionalSecondsLength: 1))
            .locale(Locale(identifier: "de_DE")))
    }

    /// Zeitlich sortierte Punkte zwischen zwei Zeiten, ohne alle zu durchlaufen.
    private func slice(_ points: [ChartPoint], from: Double, to: Double) -> [ChartPoint] {
        Array(points[firstIndex(points, from: from)..<firstIndex(points, from: max(from, to))])
    }

    private func firstIndex(_ points: [ChartPoint], from time: Double) -> Int {
        var low = 0, high = points.count
        while low < high {
            let mid = (low + high) / 2
            if points[mid].time < time { low = mid + 1 } else { high = mid }
        }
        return low
    }

    private func nearest(_ points: [ChartPoint], to time: Double) -> ChartPoint? {
        let i = firstIndex(points, from: time)
        return [i - 1, i].filter(points.indices.contains).map { points[$0] }
            .min { abs($0.time - time) < abs($1.time - time) }
    }

    private func load() async {
        guard curves == nil else { return }
        do {
            let samples = try await model.samples(for: meta.id)
            curves = await Self.makeCurves(samples, meta: meta)
            if meta.summary.held.combined == nil { recomputed = await Self.recompute(samples, meta: meta) }
        } catch {
            errorText = error.localizedDescription
        }
    }

    nonisolated private static func recompute(_ samples: [MotionSample], meta: SessionMeta) async -> SessionSummary {
        analyze(samples, calibration: meta.calibration, mode: meta.mode)
    }

    nonisolated private static func makeCurves(_ samples: [MotionSample], meta: SessionMeta) async -> [Curve] {
        var filter = LowPassFilter()
        var segment = 0
        var last: Double?
        var long: [ChartPoint] = [], lat: [ChartPoint] = [], vert: [ChartPoint] = []
        for s in samples {
            if let last, s.time - last > gapThreshold { segment += 1 }
            last = s.time
            let v = filter.add(TimedAxes(time: s.time, axes: meta.calibration.axes(s, mode: meta.mode)))
            long.append(ChartPoint(time: s.time, value: v.longitudinal, segment: segment))
            lat.append(ChartPoint(time: s.time, value: v.lateral, segment: segment))
            vert.append(ChartPoint(time: s.time, value: v.vertical, segment: segment))
        }
        func curve(_ title: String, _ color: Color, _ points: [ChartPoint]) -> Curve {
            let low = points.reduce(-0.5) { min($0, $1.value) }, high = points.reduce(0.5) { max($0, $1.value) }
            return Curve(id: title, color: color, points: points, range: (low * 1.05)...(high * 1.05))
        }
        return [
            curve("Längs (+ Gas, − Bremse)", .accelerating, long),
            curve("Quer (+ rechts, − links)", .turnRight, lat),
            curve("Vertikal", .vertical, vert),
        ]
    }

    // MARK: Teilen

    private func export(_ format: ExportFormat) {
        isExporting = true
        Task {
            do { shared = SharedFile(url: try await model.export(meta, as: format)) } catch {
                errorText = error.localizedDescription
            }
            isExporting = false
        }
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    var url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_: UIActivityViewController, context: Context) {}
}
