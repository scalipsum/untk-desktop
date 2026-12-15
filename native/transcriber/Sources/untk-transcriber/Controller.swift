import Foundation

actor Controller {
	private var session: Session?
	private var startTask: Task<Void, Never>?
	private var shuttingDown = false

	func handle(line: String) async {
		let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return }
		guard let data = trimmed.data(using: .utf8),
			let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
			let cmd = object["cmd"] as? String
		else {
			Output.error("invalid_command", "Expected a JSON object with a string \"cmd\" field", fatal: false)
			return
		}
		let id = object["id"] as? String
		switch cmd {
		case "list-devices":
			listDevices(id: id)
		case "permissions":
			Output.emit("permissions", Permissions.snapshot().merging(["id": id]) { $1 })
		case "request-permissions":
			let wantsMic = object["mic"] as? Bool ?? true
			let wantsSystem = object["system"] as? Bool ?? true
			Task.detached {
				if wantsMic { await Permissions.requestMic() }
				if wantsSystem { await Permissions.requestSystem() }
				Output.emit("permissions", Permissions.snapshot().merging(["id": id]) { $1 })
			}
		case "prepare":
			let locale = object["locale"] as? String
			Task { await self.prepare(id: id, locale: locale) }
		case "levels-only":
			begin(Session(mode: .levels, micDeviceUID: object["micDeviceId"] as? String, outputPath: nil, localeID: nil), id: id)
		case "start":
			begin(Session(mode: .record, micDeviceUID: object["micDeviceId"] as? String, outputPath: object["outputPath"] as? String, localeID: object["locale"] as? String), id: id)
		case "stop":
			await stop(id: id, reason: "requested")
		default:
			Output.error("invalid_command", "Unknown cmd \"\(cmd)\"", fatal: false, id: id)
		}
	}

	private func listDevices(id: String?) {
		do {
			Output.emit("devices", ["id": id, "devices": try CA.inputDevices().map(\.json)])
		} catch let error as HelperError {
			Output.error(error.code, error.message, fatal: false, id: id)
		} catch {
			Output.error("coreaudio", "\(error)", fatal: false, id: id)
		}
	}

	private func prepare(id: String?, locale: String?) async {
		guard #available(macOS 26, *) else {
			Output.error("transcriber_unavailable", "On-device transcription requires macOS 26 or later", fatal: false, id: id)
			return
		}
		do {
			let resolved = try await SpeechSupport.resolveLocale(locale)
			try await SpeechSupport.ensureAssets(locale: resolved)
			Output.emit("prepared", ["id": id, "locale": resolved.identifier(.bcp47)])
		} catch let error as HelperError {
			Output.error(error.code, error.message, fatal: false, id: id)
		} catch {
			Output.error("transcriber_failed", "\(error)", fatal: false, id: id)
		}
	}

	private func begin(_ next: Session, id: String?) {
		guard !shuttingDown else { return }
		guard session == nil else {
			Output.error("busy", "A \(session!.mode.rawValue) session is already running; send stop first", fatal: false, id: id)
			return
		}
		session = next
		startTask = Task {
			do {
				try await next.start(id: id)
			} catch {
				guard !next.isCancelled else { return }
				let failure = error as? HelperError ?? HelperError(code: "start_failed", message: "\(error)")
				Output.error(failure.code, failure.message, fatal: true, id: id, source: failure.source)
				await self.stop(id: nil, reason: "error", matching: next)
			}
		}
	}

	private func stop(id: String?, reason: String, matching: Session? = nil) async {
		guard let current = session, matching == nil || matching === current else {
			if matching == nil {
				Output.emit("stopped", ["id": id, "mode": nil, "transcriptPath": nil, "reason": "not-running"])
			}
			return
		}
		session = nil
		current.cancel()
		let pending = startTask
		startTask = nil
		if matching == nil {
			pending?.cancel()
			await pending?.value
		}
		await current.stop()
		Output.emit("stopped", ["id": id, "mode": current.mode.rawValue, "transcriptPath": current.transcriptPath, "reason": reason])
	}

	func shutdown() async {
		shuttingDown = true
		if session != nil { await stop(id: nil, reason: "shutdown") }
	}
}
