import AVFAudio
import CoreMedia
import Foundation
import Speech

@available(macOS 26, *)
enum SpeechSupport {
	static func makeModule(locale: Locale) -> SpeechTranscriber {
		SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [.audioTimeRange])
	}

	static func resolveLocale(_ identifier: String?) async throws -> Locale {
		guard SpeechTranscriber.isAvailable else {
			throw HelperError(code: "transcriber_unavailable", message: "On-device speech transcription is not available on this Mac")
		}
		let requested = identifier.map { Locale(identifier: $0) } ?? Locale.current
		guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: requested) else {
			throw HelperError(code: "locale_unsupported", message: "On-device transcription does not support \(requested.identifier)")
		}
		return locale
	}

	static func ensureAssets(locale: Locale) async throws {
		let module = makeModule(locale: locale)
		let status = await AssetInventory.status(forModules: [module])
		let localeID = locale.identifier(.bcp47)
		switch status {
		case .unsupported:
			throw HelperError(code: "locale_unsupported", message: "On-device transcription does not support \(localeID)")
		case .installed:
			Output.emit("assets", ["locale": localeID, "state": "installed", "progress": 1.0])
			return
		default:
			break
		}
		_ = try? await AssetInventory.reserve(locale: locale)
		guard let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) else {
			Output.emit("assets", ["locale": localeID, "state": "installed", "progress": 1.0])
			return
		}
		Output.emit("assets", ["locale": localeID, "state": "downloading", "progress": 0.0])
		let outcome = DownloadOutcome()
		Task.detached {
			do {
				try await request.downloadAndInstall()
				outcome.set(nil)
			} catch {
				outcome.set(error)
			}
		}
		while true {
			if let result = outcome.get() {
				if let error = result {
					throw HelperError(code: "assets_failed", message: "Speech model download failed: \(error.localizedDescription)")
				}
				break
			}
			try Task.checkCancellation()
			try? await Task.sleep(nanoseconds: 500_000_000)
			if outcome.get() == nil {
				Output.emit("assets", ["locale": localeID, "state": "downloading", "progress": Output.number(request.progress.fractionCompleted)])
			}
		}
		Output.emit("assets", ["locale": localeID, "state": "installed", "progress": 1.0])
	}
}

final class DownloadOutcome: @unchecked Sendable {
	private let lock = NSLock()
	private var outcome: (any Error)??

	func set(_ error: (any Error)?) {
		lock.lock()
		outcome = .some(error)
		lock.unlock()
	}

	func get() -> (any Error)?? {
		lock.lock()
		defer { lock.unlock() }
		return outcome
	}
}

@available(macOS 26, *)
final class StreamTranscriber {
	static let gapTolerance = 0.25

	let source: String
	private let module: SpeechTranscriber
	private let analyzer: SpeechAnalyzer
	private let analyzerFormat: AVAudioFormat
	private let input: AsyncStream<AnalyzerInput>.Continuation
	private let inputStream: AsyncStream<AnalyzerInput>
	private let writer: TranscriptWriter
	var sessionStartHostTime: UInt64 = 0
	private var expectedStart: Double?
	private var converter: AVAudioConverter?
	private var resultsTask: Task<Void, Never>?

	init(source: String, locale: Locale, writer: TranscriptWriter) async throws {
		self.source = source
		self.writer = writer
		module = SpeechSupport.makeModule(locale: locale)
		analyzer = SpeechAnalyzer(modules: [module], options: .init(priority: .userInitiated, modelRetention: .processLifetime))
		guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
			throw HelperError(code: "transcriber_unavailable", message: "No audio format available for the speech model", source: source)
		}
		analyzerFormat = format
		(inputStream, input) = AsyncStream.makeStream(of: AnalyzerInput.self, bufferingPolicy: .unbounded)
		do {
			try await analyzer.prepareToAnalyze(in: format)
		} catch {
			throw HelperError(code: "transcriber_failed", message: "Cannot prepare speech analyzer: \(error.localizedDescription)", source: source)
		}
	}

	func start() async throws {
		let module = module
		let source = source
		let writer = writer
		resultsTask = Task { [weak self] in
			do {
				for try await result in module.results {
					self?.handle(result, source: source, writer: writer)
				}
			} catch is CancellationError {
			} catch {
				Output.error("transcriber_failed", "Transcription stopped: \(error.localizedDescription)", fatal: false, source: source)
			}
		}
		do {
			try await analyzer.start(inputSequence: inputStream)
		} catch {
			throw HelperError(code: "transcriber_failed", message: "Cannot start speech analyzer: \(error.localizedDescription)", source: source)
		}
	}

	func append(_ chunk: MonoChunk) {
		let chunkStart = max(CA.hostTimeSeconds(chunk.hostTime) - CA.hostTimeSeconds(sessionStartHostTime), 0)
		let chunkDuration = Double(chunk.buffer.frameLength) / chunk.buffer.format.sampleRate
		var startTime: CMTime?
		if expectedStart == nil || chunkStart - expectedStart! > StreamTranscriber.gapTolerance {
			startTime = CMTime(value: CMTimeValue((chunkStart * analyzerFormat.sampleRate).rounded()), timescale: CMTimeScale(analyzerFormat.sampleRate))
			expectedStart = chunkStart + chunkDuration
		} else {
			expectedStart! += chunkDuration
		}
		if converter == nil {
			converter = AVAudioConverter(from: chunk.buffer.format, to: analyzerFormat)
			converter?.primeMethod = .none
		}
		guard let converter else { return }
		let ratio = analyzerFormat.sampleRate / chunk.buffer.format.sampleRate
		let capacity = AVAudioFrameCount((Double(chunk.buffer.frameLength) * ratio).rounded(.up)) + 32
		guard let output = AVAudioPCMBuffer(pcmFormat: analyzerFormat, frameCapacity: capacity) else { return }
		var consumed = false
		var error: NSError?
		let status = converter.convert(to: output, error: &error) { _, outStatus in
			if consumed {
				outStatus.pointee = .noDataNow
				return nil
			}
			consumed = true
			outStatus.pointee = .haveData
			return chunk.buffer
		}
		guard status != .error, output.frameLength > 0 else { return }
		input.yield(AnalyzerInput(buffer: output, bufferStartTime: startTime))
	}

	func finish() async {
		input.finish()
		do {
			try await analyzer.finalizeAndFinishThroughEndOfInput()
		} catch {
			Output.error("transcriber_failed", "Cannot finalize transcription: \(error.localizedDescription)", fatal: false, source: source)
		}
		await resultsTask?.value
	}

	func cancel() async {
		input.finish()
		await analyzer.cancelAndFinishNow()
		resultsTask?.cancel()
	}

	private func handle(_ result: SpeechTranscriber.Result, source: String, writer: TranscriptWriter) {
		let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
		let start = Output.number(result.range.start.seconds)
		let end = Output.number(CMTimeRangeGetEnd(result.range).seconds)
		let final = result.isFinal
		Output.emit("segment", ["source": source, "start": start, "end": end, "text": text, "final": final])
		if final, !text.isEmpty {
			writer.append(["source": source, "start": start, "end": end, "text": text])
		}
	}
}
