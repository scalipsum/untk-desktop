import AVFAudio
import CoreAudio
import Foundation

struct MonoChunk {
	let buffer: AVAudioPCMBuffer
	let hostTime: UInt64
}

final class DeviceCapture {
	let source: String
	let deviceID: AudioObjectID
	let format: AudioStreamBasicDescription
	let monoFormat: AVAudioFormat
	private let queue: DispatchQueue
	private var procID: AudioDeviceIOProcID?
	private let onChunk: (MonoChunk) -> Void

	init(source: String, deviceID: AudioObjectID, format: AudioStreamBasicDescription, onChunk: @escaping (MonoChunk) -> Void) throws {
		guard format.mFormatID == kAudioFormatLinearPCM, format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32 else {
			throw HelperError(code: "unsupported_format", message: "Unsupported \(source) stream format (flags \(format.mFormatFlags), \(format.mBitsPerChannel) bits)", source: source)
		}
		guard let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: format.mSampleRate, channels: 1, interleaved: false) else {
			throw HelperError(code: "unsupported_format", message: "Cannot build mono format at \(format.mSampleRate) Hz", source: source)
		}
		self.source = source
		self.deviceID = deviceID
		self.format = format
		self.monoFormat = mono
		self.onChunk = onChunk
		self.queue = DispatchQueue(label: "untk.capture.\(source)", qos: .userInteractive)
	}

	func start() throws {
		let interleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0
		let monoFormat = monoFormat
		let onChunk = onChunk
		var proc: AudioDeviceIOProcID?
		try CA.check(AudioDeviceCreateIOProcIDWithBlock(&proc, deviceID, queue) { _, inputData, inputTime, _, _ in
			let list = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
			guard let chunk = DeviceCapture.downmix(list, interleaved: interleaved, format: monoFormat, hostTime: inputTime.pointee.mHostTime) else { return }
			onChunk(chunk)
		}, "create \(source) IO proc", code: "capture_failed")
		procID = proc
		do {
			try CA.check(AudioDeviceStart(deviceID, proc), "start \(source) device", code: "capture_failed")
		} catch {
			AudioDeviceDestroyIOProcID(deviceID, proc!)
			procID = nil
			throw HelperError(code: "capture_failed", message: (error as? HelperError)?.message ?? "\(error)", source: source)
		}
	}

	func stop() {
		guard let procID else { return }
		AudioDeviceStop(deviceID, procID)
		AudioDeviceDestroyIOProcID(deviceID, procID)
		self.procID = nil
	}

	private static func downmix(_ list: UnsafeMutableAudioBufferListPointer, interleaved: Bool, format: AVAudioFormat, hostTime: UInt64) -> MonoChunk? {
		guard let first = list.first, first.mData != nil else { return nil }
		let channelsInFirst = max(Int(first.mNumberChannels), 1)
		let frames = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * (interleaved ? channelsInFirst : 1))
		guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)) else { return nil }
		buffer.frameLength = AVAudioFrameCount(frames)
		let out = buffer.floatChannelData![0]
		if interleaved {
			let input = first.mData!.assumingMemoryBound(to: Float.self)
			let scale = 1 / Float(channelsInFirst)
			for frame in 0..<frames {
				var sum: Float = 0
				for channel in 0..<channelsInFirst { sum += input[frame * channelsInFirst + channel] }
				out[frame] = sum * scale
			}
		} else {
			let usable = list.filter { $0.mData != nil && Int($0.mDataByteSize) >= frames * MemoryLayout<Float>.size }
			let scale = 1 / Float(max(usable.count, 1))
			for index in 0..<frames { out[index] = 0 }
			for channel in usable {
				let input = channel.mData!.assumingMemoryBound(to: Float.self)
				for index in 0..<frames { out[index] += input[index] * scale }
			}
		}
		return MonoChunk(buffer: buffer, hostTime: hostTime)
	}
}
