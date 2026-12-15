import Foundation

enum Output {
	private static let lock = NSLock()
	private static let stdout = FileHandle.standardOutput

	static func emit(_ type: String, _ fields: [String: Any?] = [:]) {
		var object: [String: Any] = ["type": type]
		for (key, value) in fields {
			if let value { object[key] = value }
		}
		guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes, .sortedKeys]) else { return }
		lock.lock()
		defer { lock.unlock() }
		stdout.write(data)
		stdout.write(Data([0x0A]))
	}

	static func error(_ code: String, _ message: String, fatal: Bool, id: String? = nil, source: String? = nil) {
		emit("error", ["code": code, "message": message, "fatal": fatal, "id": id, "source": source])
	}

	static func number(_ value: Double, places: Int = 3) -> NSDecimalNumber {
		guard value.isFinite else { return 0 }
		return NSDecimalNumber(string: String(format: "%.\(places)f", value))
	}

	static func log(_ message: String) {
		FileHandle.standardError.write(Data("[untk-transcriber] \(message)\n".utf8))
	}
}

struct HelperError: Error {
	let code: String
	let message: String
	var source: String? = nil
}
