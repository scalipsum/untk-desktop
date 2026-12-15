import CoreAudio
import Foundation

final class SystemTap {
	private var tapID = AudioObjectID(kAudioObjectUnknown)
	private var aggregateID = AudioObjectID(kAudioObjectUnknown)
	private var capture: DeviceCapture?

	func start(onChunk: @escaping (MonoChunk) -> Void) throws {
		let description = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
		description.name = "UNTK Labs call transcript"
		description.isPrivate = true
		description.muteBehavior = .unmuted
		var tap = AudioObjectID(kAudioObjectUnknown)
		try CA.check(AudioHardwareCreateProcessTap(description, &tap), "create system audio tap", code: "system_tap_failed")
		tapID = tap

		do {
			let tapUID = try CA.string(tap, kAudioTapPropertyUID)
			let aggregate: [String: Any] = [
				kAudioAggregateDeviceNameKey: "UNTK Labs System Audio",
				kAudioAggregateDeviceUIDKey: "com.untklabs.transcriber.\(UUID().uuidString)",
				kAudioAggregateDeviceIsPrivateKey: true,
				kAudioAggregateDeviceIsStackedKey: false,
				kAudioAggregateDeviceTapAutoStartKey: true,
				kAudioAggregateDeviceSubDeviceListKey: [] as [Any],
				kAudioAggregateDeviceTapListKey: [
					[
						kAudioSubTapUIDKey: tapUID,
						kAudioSubTapDriftCompensationKey: true,
					]
				],
			]
			var aggregateDevice = AudioObjectID(kAudioObjectUnknown)
			try CA.check(AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &aggregateDevice), "create aggregate device", code: "system_tap_failed")
			aggregateID = aggregateDevice

			let format = try CA.get(tap, kAudioTapPropertyFormat, initial: AudioStreamBasicDescription())
			let capture = try DeviceCapture(source: "system", deviceID: aggregateDevice, format: format, onChunk: onChunk)
			try capture.start()
			self.capture = capture
		} catch {
			stop()
			if let error = error as? HelperError { throw HelperError(code: error.code, message: error.message, source: "system") }
			throw error
		}
	}

	func stop() {
		capture?.stop()
		capture = nil
		if aggregateID != kAudioObjectUnknown {
			AudioHardwareDestroyAggregateDevice(aggregateID)
			aggregateID = AudioObjectID(kAudioObjectUnknown)
		}
		if tapID != kAudioObjectUnknown {
			AudioHardwareDestroyProcessTap(tapID)
			tapID = AudioObjectID(kAudioObjectUnknown)
		}
	}
}
