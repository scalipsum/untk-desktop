# untk-transcriber

`untk-transcriber` is a macOS helper for the Call Transcript feature. It captures two separate streams and transcribes each one on device:

- the **microphone** ("You"), from a selectable input device;
- **system audio** ("Them"), everything the Mac plays. It is captured through a Core Audio process tap (`CATapDescription`, `AudioHardwareCreateProcessTap`) and a private aggregate device, so it works with headphones and needs no Screen Recording permission.

Speech-to-text uses `SpeechAnalyzer` + `SpeechTranscriber` (macOS 26+), one analyzer per stream. Audio never leaves the Mac. The only network use is the one-time download of the speech model for a locale through `AssetInventory`, which is a model download from Apple.

The protocol the Electron main process speaks to the helper is in [`PROTOCOL.md`](PROTOCOL.md).

## Build

You need Swift 6.x. The Command Line Tools are enough; Xcode is not needed.

```sh
bun run build:transcriber          # universal (arm64 + x86_64) → native/transcriber/dist/untk-transcriber
sh scripts/build-transcriber.sh arm64
```

The script builds in release mode and copies the binary to `native/transcriber/dist/`. It signs the binary ad hoc with the hardened runtime and `Support/entitlements.plist`, which is enough for local runs and `bun run dev`. For releases, electron-builder re-signs it with the Developer ID (see below). `Support/Info.plist` is embedded in the binary's `__TEXT,__info_plist` section, which gives it a bundle identifier (`com.untklabs.desktop.transcriber`) and usage strings.

The deployment target is macOS 14.4 and `Speech.framework` is weak-linked. On macOS 14.4–15, `list-devices`, `permissions` and `levels-only` work, and `start` fails with `transcriber_unavailable`.

## Manual test

`B=native/transcriber/dist/untk-transcriber`. Run these from a terminal app that has, or can be granted, Microphone and System Audio Recording permission. Permission is attributed to the terminal app, not to the helper (see "Permissions").

```sh
# devices and permission state
printf '{"cmd":"list-devices"}\n{"cmd":"permissions"}\n' | $B

# trigger the prompts (only shows prompts for permissions that are still undetermined)
(echo '{"cmd":"request-permissions"}'; sleep 30) | $B

# source check: system levels must jump while the sound plays, mic levels while you speak
(echo '{"cmd":"levels-only"}'; sleep 1; afplay /System/Library/Sounds/Glass.aiff; sleep 1; echo '{"cmd":"stop"}'; sleep 0.5) | $B

# record: expect a final "system" segment with the spoken sentence, and the same line in /tmp/call.jsonl
(echo '{"cmd":"start","outputPath":"/tmp/call.jsonl"}'; sleep 2; say "Please send the signed contract to the legal team by Friday."; sleep 2; echo '{"cmd":"stop"}'; sleep 5) | $B | grep -v '"level"'
cat /tmp/call.jsonl
```

Use `"micDeviceId":"<id from list-devices>"` to pick a microphone and `"locale":"en-US"` to pick a language. Closing stdin also stops the session cleanly.

## Permissions

### How TCC attributes the helper

When Electron's main process spawns the helper (`child_process.spawn`, which is `posix_spawn` underneath), macOS treats the **parent app as the responsible process**. Every TCC decision for the helper is made, prompted, and recorded against the parent app:

- The prompts say "UNTK Labs would like to access the microphone" and "…record system audio". In `bun run dev` they name "Electron".
- The entries in System Settings → Privacy & Security → Microphone and → Screen & System Audio Recording → "System Audio Recording Only" belong to the parent app. The helper never appears there.
- The usage strings shown in the prompts come from the **parent app's** Info.plist. A missing key means the access is denied (and for the microphone, the process is killed).
- `permissions` and `request-permissions` therefore report and request the parent app's state.

We verified this empirically. The helper ran as a descendant of VS Code (an Electron app with `NSMicrophoneUsageDescription`, `NSAudioCaptureUsageDescription` and `com.apple.security.device.audio-input`). `permissions` reported VS Code's grants, and the capture worked without any grant to the helper binary.

System audio capture has no public status or request API. The helper uses the private `TCC.framework` calls `TCCAccessPreflight` / `TCCAccessRequest` with the service `kTCCServiceAudioCapture`, loaded through `dlopen`. If they are missing on a future macOS, `system` reports `unknown`, and `request-permissions` falls back to briefly starting a tap, which triggers the prompt. Notarization does not reject private API use; the Mac App Store would.

### What the Electron app needs (not done in this PR)

1. **Info.plist usage strings** (`electron-builder.yml`). The current release already has Electron's generic defaults for both keys. Replace them with our own wording:

   ```yaml
   mac:
     extendInfo:
       NSMicrophoneUsageDescription: UNTK Labs transcribes your side of a call on this Mac. Audio never leaves your Mac.
       NSAudioCaptureUsageDescription: UNTK Labs transcribes the other side of a call on this Mac. Audio never leaves your Mac.
   ```

2. **Hardened-runtime entitlement `com.apple.security.device.audio-input`.** Without it, a hardened app is denied microphone access silently: no prompt, and the input is all zeros. The installed v0.1.x build is signed with only electron-builder's default entitlements (`allow-jit`, `allow-unsigned-executable-memory`, `disable-library-validation`), so it lacks this one. Add two files. electron-builder picks them up automatically from `build/`: `entitlements.mac.plist` for the app, and `entitlements.mac.inherit.plist` for every nested binary, including the helper and Electron's own helpers. Both files should contain the three defaults plus:

   ```xml
   <key>com.apple.security.device.audio-input</key>
   <true/>
   ```

   System audio capture has **no entitlement**. It is governed only by `NSAudioCaptureUsageDescription` and the TCC prompt. It does not need Screen Recording. No sandbox entitlements are involved, because the app is not sandboxed.

3. **Embed the helper in `Contents/MacOS/`.** That is Apple's documented place for helper executables (`Contents/Helpers/` also works). Do not use `Contents/Resources/`, which is for non-code. The helper must not live inside `app.asar`.

   ```yaml
   mac:
     extraFiles:
       - from: native/transcriber/dist/untk-transcriber
         to: MacOS/untk-transcriber
   ```

   `@electron/osx-sign` signs every Mach-O it finds in the bundle with the Developer ID, `--options runtime`, a secure timestamp, and the `entitlementsInherit` file. That meets notarization's requirements (all code signed, hardened runtime, timestamp). If a future electron-builder skips it, list it under `mac.binaries`. Run `bun run build:transcriber` before `dist:mac`, in CI too: the release runner needs Swift 6 and the macOS 26 SDK. The universal binary works in both the x64 and the arm64 DMG.

4. **Spawn it** from main. Use `path.join(process.resourcesPath, '..', 'MacOS', 'untk-transcriber')` when packaged and `native/transcriber/dist/untk-transcriber` in dev. Read stdout line by line, send `stop` and wait for `stopped` before quitting, and treat an unexpected exit as "recording stopped". Final segments are already on disk. Electron.app in `node_modules` already has both usage strings, so `bun run dev` works without changes.

## Known limits and risks

- **Echo**: on speakers, the microphone hears the other side, so "You" can repeat "Them". Headphones avoid it. A later step can add voice processing (AEC) or drop mic segments that duplicate overlapping system text.
- **Captures all system audio**, not just the call app: music and notification sounds are transcribed too. `CATapDescription` can be limited to specific processes or bundle IDs later.
- The system tap delivers no buffers while nothing is playing. The helper timestamps every buffer from the host clock, so segment times stay aligned with wall-clock time, and it emits `rms: 0` for idle sources.
- Not handled yet: a microphone being unplugged mid-call, or the default output device changing mid-call. The global tap is not bound to a device, but this was not tested.
- Bluetooth headsets switch to the low-quality hands-free profile while their microphone is open. This is OS behaviour.
- One locale is used for both streams, and mixed-language calls are not supported.
- The private TCC SPI (see above) is used for system-audio status and for the request prompt.
