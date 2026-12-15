// swift-tools-version:6.0
import PackageDescription

let infoPlist = Context.packageDirectory + "/Support/Info.plist"

let package = Package(
	name: "untk-transcriber",
	platforms: [.macOS("14.4")],
	targets: [
		.executableTarget(
			name: "untk-transcriber",
			path: "Sources/untk-transcriber",
			swiftSettings: [.swiftLanguageMode(.v5)],
			linkerSettings: [
				.unsafeFlags([
					"-Xlinker", "-sectcreate",
					"-Xlinker", "__TEXT",
					"-Xlinker", "__info_plist",
					"-Xlinker", infoPlist,
				])
			]
		)
	]
)
