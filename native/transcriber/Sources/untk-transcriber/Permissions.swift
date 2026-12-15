import AVFoundation
import CoreAudio
import Foundation

enum Permissions {
	private typealias PreflightFn = @convention(c) (CFString, CFDictionary?) -> Int
	private typealias RequestFn = @convention(c) (CFString, CFDictionary?, @escaping @convention(block) (Bool) -> Void) -> Void

	private static let audioCaptureService = "kTCCServiceAudioCapture" as CFString
	private static let tcc = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

	private static var preflight: PreflightFn? {
		guard let tcc, let symbol = dlsym(tcc, "TCCAccessPreflight") else { return nil }
		return unsafeBitCast(symbol, to: PreflightFn.self)
	}

	private static var request: RequestFn? {
		guard let tcc, let symbol = dlsym(tcc, "TCCAccessRequest") else { return nil }
		return unsafeBitCast(symbol, to: RequestFn.self)
	}

	static func micStatus() -> String {
		switch AVCaptureDevice.authorizationStatus(for: .audio) {
		case .authorized: return "granted"
		case .denied: return "denied"
		case .restricted: return "restricted"
		case .notDetermined: return "undetermined"
		@unknown default: return "unknown"
		}
	}

	static func systemStatus() -> String {
		guard let preflight else { return "unknown" }
		switch preflight(audioCaptureService, nil) {
		case 0: return "granted"
		case 1: return "denied"
		default: return "undetermined"
		}
	}

	static func snapshot() -> [String: Any?] {
		["mic": micStatus(), "system": systemStatus()]
	}

	static func requestMic() async {
		guard AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined else { return }
		_ = await AVCaptureDevice.requestAccess(for: .audio)
	}

	static func requestSystem() async {
		guard systemStatus() != "granted" else { return }
		if let request {
			await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
				request(audioCaptureService, nil) { _ in continuation.resume() }
			}
			return
		}
		let tap = SystemTap()
		do {
			try tap.start { _ in }
			try? await Task.sleep(nanoseconds: 500_000_000)
		} catch {
			Output.log("system permission probe failed: \(error)")
		}
		tap.stop()
	}
}
