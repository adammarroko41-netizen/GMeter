// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GMeterCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "GMeterCore", targets: ["GMeterCore"])],
    targets: [
        .target(name: "GMeterCore"),
        .testTarget(name: "GMeterCoreTests", dependencies: ["GMeterCore"]),
    ]
)
