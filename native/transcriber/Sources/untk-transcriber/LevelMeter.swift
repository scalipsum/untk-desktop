import AVFAudio
import Foundation

final class LevelMeter {
	static let rate: Double = 15

	private let source: String
	private var sumSquares: Double = 0
	private var frames = 0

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
				let rms = (sumSquares / Double(frames)).squareRoot()
				Output.emit("level", ["source": source, "rms": Output.number(rms, places: 4)])
				sumSquares = 0
				frames = 0
			}
		}
	}
}
