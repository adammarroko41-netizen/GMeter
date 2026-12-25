import UIKit

/// Sperrt die Ausrichtung während der Aufnahme, sonst drehen starke Querkräfte das Bild.
final class AppDelegate: NSObject, UIApplicationDelegate {
    private static var locked: UIInterfaceOrientationMask?

    func application(_: UIApplication, supportedInterfaceOrientationsFor _: UIWindow?) -> UIInterfaceOrientationMask {
        Self.locked ?? .allButUpsideDown
    }

    static func lockOrientation() {
        locked = switch scene?.effectiveGeometry.interfaceOrientation {
        case .landscapeLeft: .landscapeLeft
        case .landscapeRight: .landscapeRight
        default: .portrait
        }
        refresh()
    }

    static func unlockOrientation() {
        locked = nil
        refresh()
    }

    private static var scene: UIWindowScene? { UIApplication.shared.connectedScenes.first as? UIWindowScene }

    private static func refresh() {
        for window in scene?.windows ?? [] {
            var controller = window.rootViewController
            while let current = controller {
                current.setNeedsUpdateOfSupportedInterfaceOrientations()
                controller = current.presentedViewController
            }
        }
    }
}
