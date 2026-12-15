import Foundation

final class TranscriptWriter {
	let path: String
	private let handle: FileHandle
	private let lock = NSLock()

	init(path: String) throws {
		guard path.hasPrefix("/") else { throw HelperError(code: "invalid_output_path", message: "outputPath must be an absolute path") }
		let url = URL(fileURLWithPath: path).standardizedFileURL
		do {
			try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
			if !FileManager.default.fileExists(atPath: url.path) {
				guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
					throw HelperError(code: "invalid_output_path", message: "Cannot create \(url.path)")
				}
			}
			handle = try FileHandle(forWritingTo: url)
			try handle.seekToEnd()
		} catch let error as HelperError {
			throw error
		} catch {
			throw HelperError(code: "invalid_output_path", message: "Cannot open \(url.path): \(error.localizedDescription)")
		}
		self.path = url.path
	}

	func append(_ segment: [String: Any]) {
		guard let data = try? JSONSerialization.data(withJSONObject: segment, options: [.withoutEscapingSlashes, .sortedKeys]) else { return }
		lock.lock()
		defer { lock.unlock() }
		do {
			try handle.write(contentsOf: data + Data([0x0A]))
			try handle.synchronize()
		} catch {
			Output.error("write_failed", "Cannot append to \(path): \(error.localizedDescription)", fatal: false)
		}
	}

	func close() {
		lock.lock()
		defer { lock.unlock() }
		try? handle.close()
	}
}
