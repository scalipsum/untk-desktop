import AVFAudio
import Foundation

final class LevelMeter {
	static let rate: Double = 15

	private let source: String
	private let lock = NSLock()
	private var sumSquares: Double = 0
	private var frames = 0
	private var lastEmit = Date.distantPast

	init(source: String) {
		self.source = source
	}

	func feed(_ buffer: AVAudioPCMBuffer) {
		guard let samples = buffer.floatChannelData?[0] else { return }
		let window = max(Int(buffer.format.sampleRate / LevelMeter.rate), 1)
		for index in 0..<Int(buffer.frameLength) {
			let sample = Double(samples[index])
			sumSquares += sample * sample
			frames += 1
			if frames >= window {
				emit((sumSquares / Double(frames)).squareRoot())
				sumSquares = 0
				frames = 0
			}
		}
	}

	func emitSilenceIfIdle() {
		lock.lock()
		let idle = Date().timeIntervalSince(lastEmit) > 2.5 / LevelMeter.rate
		lock.unlock()
		if idle { emit(0) }
	}

	private func emit(_ rms: Double) {
		lock.lock()
		lastEmit = Date()
		lock.unlock()
		Output.emit("level", ["source": source, "rms": Output.number(rms, places: 4)])
	}
}
