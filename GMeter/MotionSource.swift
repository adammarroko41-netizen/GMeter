import CoreMotion
import Foundation
import GMeterCore

protocol MotionSource: AnyObject {
    var origin: SampleOrigin { get }
    var isAvailable: Bool { get }
    /// `handler` läuft immer auf `queue`.
    func start(rate: Double, queue: DispatchQueue, handler: @escaping @Sendable (Result<MotionSample, Error>) -> Void)
    func stop()
}

func makeMotionSource() -> MotionSource {
    #if targetEnvironment(simulator)
    DemoMotionSource()
    #else
    DeviceMotionSource()
    #endif
}

final class DeviceMotionSource: MotionSource {
    private let manager = CMMotionManager()

    let origin = SampleOrigin.sensor
    var isAvailable: Bool { manager.isDeviceMotionAvailable }

    func start(rate: Double, queue: DispatchQueue, handler: @escaping @Sendable (Result<MotionSample, Error>) -> Void) {
        let operations = OperationQueue()
        operations.maxConcurrentOperationCount = 1
        operations.underlyingQueue = queue
        manager.deviceMotionUpdateInterval = 1 / rate
        manager.startDeviceMotionUpdates(to: operations) { motion, error in
            if let motion {
                let u = motion.userAcceleration, g = motion.gravity
                handler(.success(MotionSample(time: motion.timestamp,
                                              userAcceleration: Vec3(u.x, u.y, u.z),
                                              gravity: Vec3(g.x, g.y, g.z))))
            } else if let error {
                handler(.failure(error))
            }
        }
    }

    func stop() { manager.stopDeviceMotionUpdates() }
}

#if targetEnvironment(simulator)
/// Der Simulator hat keinen Bewegungssensor. Diese Quelle spielt eine erfundene Runde in Dauerschleife ab,
/// montiert wie ein aufrechtes Handy mit der Rückseite in Fahrtrichtung.
final class DemoMotionSource: MotionSource {
    enum Scene { case drive, standstill, launch }

    let origin = SampleOrigin.demo
    let isAvailable = true

    private var timer: DispatchSourceTimer?
    private let lock = NSLock()
    private var scene = Scene.drive
    private var sceneStart = ProcessInfo.processInfo.systemUptime

    func show(_ scene: Scene) {
        lock.withLock {
            self.scene = scene
            sceneStart = ProcessInfo.processInfo.systemUptime
        }
    }

    func start(rate: Double, queue: DispatchQueue, handler: @escaping @Sendable (Result<MotionSample, Error>) -> Void) {
        stop()
        var smooth = Vec3.zero // längs, quer, vertikal
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: 1 / rate, leeway: .milliseconds(1))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let now = ProcessInfo.processInfo.systemUptime
            let (scene, start) = lock.withLock { (self.scene, self.sceneStart) }
            let target = Self.target(scene, at: now - start)
            smooth += (target - smooth) * (1 - exp(-6 / rate))
            var a = scene == .standstill ? .zero : smooth
            let noise = scene == .standstill ? 0.003 : 0.03
            for i in 0..<3 { a[i] += .random(in: -noise...noise) }
            handler(.success(MotionSample(time: now, userAcceleration: -Vec3(a.y, a.z, -a.x), gravity: Vec3(0, -1, 0))))
        }
        timer.resume()
        self.timer = timer
    }

    func stop() {
        timer?.cancel()
        timer = nil
    }

    private static func target(_ scene: Scene, at t: Double) -> Vec3 {
        switch scene {
        case .standstill: return .zero
        case .launch: return Vec3(0.3, 0, 0)
        case .drive:
            switch t.truncatingRemainder(dividingBy: 18) {
            case ..<2: return .zero
            case ..<5: return Vec3(0.5, 0, 0)
            case ..<6.5: return Vec3(-1, 0, 0.05)
            case ..<10: return Vec3(0, 1.2, 0.15)
            case ..<12: return Vec3(0.45, 0, -0.1)
            case ..<13: return Vec3(-0.7, 0, 0)
            case ..<16: return Vec3(0, -1.1, 0.1)
            default: return Vec3(0.3, 0, 0)
            }
        }
    }
}
#endif
