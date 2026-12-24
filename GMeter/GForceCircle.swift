import GMeterCore
import SwiftUI

/// Gas oben, Bremsen unten, Rechtskurve rechts.
struct GForceCircle: View {
    var current: AxisValues
    var peaks: DirectionValues

    /// Wächst mit den Peaks und fällt erst, wenn sie zurückgesetzt werden.
    private var scale: Double {
        let largest = max(peaks.accelerating, peaks.braking, peaks.left, peaks.right)
        return [1.5, 2, 3, 5].first { $0 >= largest } ?? 8
    }

    var body: some View {
        Canvas { context, size in
            let radius = min(size.width, size.height) / 2 - 18
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            func point(_ lateral: Double, _ longitudinal: Double) -> CGPoint {
                CGPoint(x: center.x + lateral / scale * radius, y: center.y - longitudinal / scale * radius)
            }
            func ring(_ g: Double) -> Path {
                let r = g / scale * radius
                return Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r))
            }

            let step = scale <= 2 ? 0.5 : 1.0
            for g in stride(from: step, to: scale, by: step) {
                context.stroke(ring(g), with: .color(.secondary.opacity(0.35)), lineWidth: 1)
                context.draw(Text(g.formatted()).font(.caption2).foregroundStyle(.secondary),
                             at: point(g * 0.707, g * 0.707))
            }
            context.stroke(ring(scale), with: .color(.secondary), lineWidth: 2)
            var cross = Path()
            cross.move(to: point(-scale, 0)); cross.addLine(to: point(scale, 0))
            cross.move(to: point(0, -scale)); cross.addLine(to: point(0, scale))
            context.stroke(cross, with: .color(.secondary.opacity(0.35)), lineWidth: 1)

            let markers: [(Double, Double, Double, Color)] = [
                (peaks.accelerating, 0, 1, .accelerating), (peaks.braking, 0, -1, .braking),
                (peaks.left, -1, 0, .turnLeft), (peaks.right, 1, 0, .turnRight),
            ]
            for (value, x, y, color) in markers where value > 0.005 {
                let g = min(value, scale)
                let p = point(x * g, y * g)
                var bar = Path()
                bar.move(to: CGPoint(x: p.x - 12 * y, y: p.y - 12 * x))
                bar.addLine(to: CGPoint(x: p.x + 12 * y, y: p.y + 12 * x))
                context.stroke(bar, with: .color(color), style: StrokeStyle(lineWidth: 5, lineCap: .round))
            }

            let length = (current.lateral * current.lateral + current.longitudinal * current.longitudinal).squareRoot()
            let limit = length > scale ? scale / length : 1
            let dot = point(current.lateral * limit, current.longitudinal * limit)
            context.fill(Path(ellipseIn: CGRect(x: dot.x - 11, y: dot.y - 11, width: 22, height: 22)), with: .color(.primary))
        }
        .overlay(alignment: .top) { caption("Gas") }
        .overlay(alignment: .bottom) { caption("Bremse") }
        .overlay(alignment: .leading) { caption("L") }
        .overlay(alignment: .trailing) { caption("R") }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityElement()
        .accessibilityLabel("G-Kreis, Skala bis \(scale.formatted()) G")
        .accessibilityValue("längs \(gText(current.longitudinal, signed: true)), quer \(gText(current.lateral, signed: true))")
    }

    private func caption(_ text: String) -> some View {
        Text(text).font(.caption2).foregroundStyle(.secondary)
    }
}
