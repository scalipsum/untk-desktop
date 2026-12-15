import CoreAudio
import Foundation

final class Session {
	enum Mode: String {
		case levels
		case record
	}

	let mode: Mode
	private let micDeviceUID: String?
	private let outputPath: String?
	private let localeID: String?
	private let lock = NSLock()
	private var cancelled = false
	private var mic: DeviceCapture?
	private let system = SystemTap()
	private var writer: TranscriptWriter?
	private var transcribers: [String: AnyObject] = [:]
	private var idleTimer: DispatchSourceTimer?

	var transcriptPath: String? { writer?.path }

	init(mode: Mode, micDeviceUID: String?, outputPath: String?, localeID: String?) {
		self.mode = mode
		self.micDeviceUID = micDeviceUID
		self.outputPath = outputPath
		self.localeID = localeID
	}

	private var isCancelled: Bool {
		lock.lock()
		defer { lock.unlock() }
		return cancelled
	}

	func start(id: String?) async throws {
		var localeTag: String?

		if mode == .record {
			guard let outputPath else { throw HelperError(code: "invalid_output_path", message: "start requires outputPath") }
			guard #available(macOS 26, *) else {
				throw HelperError(code: "transcriber_unavailable", message: "On-device transcription requires macOS 26 or later")
			}
			let writer = try TranscriptWriter(path: outputPath)
			self.writer = writer
			let locale = try await SpeechSupport.resolveLocale(localeID)
			localeTag = locale.identifier(.bcp47)
			try await SpeechSupport.ensureAssets(locale: locale)
			guard !isCancelled else { return }
			for source in ["mic", "system"] {
				let transcriber = try await StreamTranscriber(source: source, locale: locale, writer: writer)
				try await transcriber.start()
				transcribers[source] = transcriber
			}
			guard !isCancelled else { return }
		}

		let startHostTime = AudioGetCurrentHostTime()
		let startedAt = Date()
		if #available(macOS 26, *) {
			for case let transcriber as StreamTranscriber in transcribers.values {
				transcriber.sessionStartHostTime = startHostTime
			}
		}
		let micMeter = LevelMeter(source: "mic")
		let systemMeter = LevelMeter(source: "system")
		let micSink = sink(for: "mic", meter: micMeter)
		let systemSink = sink(for: "system", meter: systemMeter)

		var micDevice: InputDevice?
		if Permissions.micStatus() == "denied" || Permissions.micStatus() == "restricted" {
			Output.error("mic_permission_denied", "Microphone access is denied for this app", fatal: false, id: id, source: "mic")
		}
		do {
			let device = try CA.resolveInputDevice(uid: micDeviceUID)
			let capture = try DeviceCapture(source: "mic", deviceID: device.id, format: try CA.firstInputStreamFormat(device.id), onChunk: micSink)
			try capture.start()
			mic = capture
			micDevice = device
		} catch let error as HelperError {
			Output.error(error.code, error.message, fatal: false, id: id, source: "mic")
		}

		if Permissions.systemStatus() == "denied" {
			Output.error("system_permission_denied", "System audio recording is denied for this app", fatal: false, id: id, source: "system")
		}
		var systemRunning = false
		do {
			try system.start(onChunk: systemSink)
			systemRunning = true
		} catch let error as HelperError {
			Output.error(error.code, error.message, fatal: false, id: id, source: "system")
		}

		guard mic != nil || systemRunning else {
			throw HelperError(code: "capture_failed", message: "Neither the microphone nor system audio could be captured")
		}

		let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "untk.levels.idle"))
		timer.schedule(deadline: .now() + 0.2, repeating: 1 / LevelMeter.rate)
		timer.setEventHandler {
			micMeter.emitSilenceIfIdle()
			systemMeter.emitSilenceIfIdle()
		}
		timer.resume()
		idleTimer = timer

		Output.emit("started", [
			"id": id,
			"mode": mode.rawValue,
			"transcriptPath": writer?.path,
			"locale": localeTag,
			"startedAt": ISO8601DateFormatter.withFractionalSeconds.string(from: startedAt),
			"sources": [
				"mic": mic != nil ? ["deviceId": micDevice?.uid ?? "", "name": micDevice?.name ?? ""] as [String: Any] : NSNull(),
				"system": systemRunning,
			] as [String: Any],
		])
	}

	private func sink(for source: String, meter: LevelMeter) -> (MonoChunk) -> Void {
		var transcriber: AnyObject?
		lock.lock()
		transcriber = transcribers[source]
		lock.unlock()
		return { chunk in
			meter.feed(chunk.buffer)
			if #available(macOS 26, *), let transcriber = transcriber as? StreamTranscriber {
				transcriber.append(chunk)
			}
		}
	}

	func cancel() {
		lock.lock()
		cancelled = true
		lock.unlock()
	}

	func stop() async {
		cancel()
		idleTimer?.cancel()
		idleTimer = nil
		mic?.stop()
		mic = nil
		system.stop()
		if #available(macOS 26, *) {
			for case let transcriber as StreamTranscriber in transcribers.values {
				await transcriber.finish()
			}
		}
		transcribers = [:]
		writer?.close()
	}
}

extension ISO8601DateFormatter {
	static let withFractionalSeconds: ISO8601DateFormatter = {
		let formatter = ISO8601DateFormatter()
		formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
		return formatter
	}()
}
