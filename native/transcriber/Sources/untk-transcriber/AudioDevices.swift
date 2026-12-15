import CoreAudio
import Foundation

struct InputDevice {
	let id: AudioObjectID
	let uid: String
	let name: String
	let channels: Int
	let sampleRate: Double
	let transport: String
	let isDefault: Bool

	var json: [String: Any] {
		["id": uid, "name": name, "channels": channels, "sampleRate": sampleRate, "transport": transport, "isDefault": isDefault]
	}
}

enum CA {
	static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
		AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
	}

	static func check(_ status: OSStatus, _ what: String, code: String = "coreaudio") throws {
		guard status == noErr else { throw HelperError(code: code, message: "\(what) failed (OSStatus \(status))") }
	}

	static func get<T: BitwiseCopyable>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal, initial: T) throws -> T {
		var address = address(selector, scope)
		var value = initial
		var size = UInt32(MemoryLayout<T>.size)
		try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value), "get property \(selector)")
		return value
	}

	static func getArray<T: BitwiseCopyable>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal, of: T.Type, zero: T) throws -> [T] {
		var address = address(selector, scope)
		var size: UInt32 = 0
		try check(AudioObjectGetPropertyDataSize(object, &address, 0, nil, &size), "size of property \(selector)")
		var values = [T](repeating: zero, count: Int(size) / MemoryLayout<T>.stride)
		try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, &values), "get property \(selector)")
		return Array(values.prefix(Int(size) / MemoryLayout<T>.stride))
	}

	static func string(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) throws -> String {
		var address = address(selector)
		var value: Unmanaged<CFString>?
		var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
		try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value), "get string property \(selector)")
		guard let value else { throw HelperError(code: "coreaudio", message: "property \(selector) is empty") }
		return value.takeRetainedValue() as String
	}

	static func defaultInputDevice() throws -> AudioObjectID {
		try get(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, initial: AudioObjectID(kAudioObjectUnknown))
	}

	static func inputChannelCount(_ device: AudioObjectID) -> Int {
		var address = address(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeInput)
		var size: UInt32 = 0
		guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0 else { return 0 }
		let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
		defer { raw.deallocate() }
		guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, raw) == noErr else { return 0 }
		let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
		return list.reduce(0) { $0 + Int($1.mNumberChannels) }
	}

	static func transport(_ device: AudioObjectID) -> String {
		let value = (try? get(device, kAudioDevicePropertyTransportType, initial: UInt32(0))) ?? 0
		switch value {
		case kAudioDeviceTransportTypeBuiltIn: return "built-in"
		case kAudioDeviceTransportTypeUSB: return "usb"
		case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
		case kAudioDeviceTransportTypeAggregate: return "aggregate"
		case kAudioDeviceTransportTypeVirtual: return "virtual"
		case kAudioDeviceTransportTypeContinuityCaptureWired, kAudioDeviceTransportTypeContinuityCaptureWireless: return "continuity"
		case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "display"
		case kAudioDeviceTransportTypeThunderbolt: return "thunderbolt"
		default: return "other"
		}
	}

	static func inputDevices() throws -> [InputDevice] {
		let all = try getArray(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDevices, of: AudioObjectID.self, zero: 0)
		let defaultID = (try? defaultInputDevice()) ?? AudioObjectID(kAudioObjectUnknown)
		return all.compactMap { id in
			let channels = inputChannelCount(id)
			guard channels > 0, let uid = try? string(id, kAudioDevicePropertyDeviceUID) else { return nil }
			let name = (try? string(id, kAudioObjectPropertyName)) ?? uid
			let rate = (try? get(id, kAudioDevicePropertyNominalSampleRate, initial: Float64(0))) ?? 0
			return InputDevice(id: id, uid: uid, name: name, channels: channels, sampleRate: rate, transport: transport(id), isDefault: id == defaultID)
		}
	}

	static func resolveInputDevice(uid: String?) throws -> InputDevice {
		let devices = try inputDevices()
		if let uid, !uid.isEmpty, uid != "default" {
			guard let device = devices.first(where: { $0.uid == uid }) else {
				throw HelperError(code: "device_not_found", message: "No input device with id \(uid)", source: "mic")
			}
			return device
		}
		guard let device = devices.first(where: { $0.isDefault }) ?? devices.first else {
			throw HelperError(code: "no_input_device", message: "No input device available", source: "mic")
		}
		return device
	}

	static func firstInputStreamFormat(_ device: AudioObjectID) throws -> AudioStreamBasicDescription {
		let streams = try getArray(device, kAudioDevicePropertyStreams, scope: kAudioObjectPropertyScopeInput, of: AudioObjectID.self, zero: 0)
		guard let stream = streams.first else { throw HelperError(code: "coreaudio", message: "Device \(device) has no input streams") }
		return try get(stream, kAudioStreamPropertyVirtualFormat, initial: AudioStreamBasicDescription())
	}

	static func hostTimeSeconds(_ hostTime: UInt64) -> Double {
		Double(AudioConvertHostTimeToNanos(hostTime)) / 1_000_000_000
	}
}
