# untk-transcriber protocol (version 1)

`untk-transcriber` is a long-lived macOS helper process. The Electron main process spawns it, writes commands to its **stdin** and reads events from its **stdout**. Audio never leaves the Mac: capture and speech recognition are both on device, and the only thing written to disk is the transcript file named in `start`.

## Framing

- UTF-8, newline-delimited JSON (JSONL). One JSON object per line in both directions. No pretty printing, no embedded newlines.
- **stdin** carries commands only. Blank lines are ignored.
- **stdout** carries events only. Every line is a JSON object with a string `type` field.
- **stderr** is free-form diagnostics for logs. Never parse it.
- Unknown fields in commands are ignored. Consumers must ignore unknown event fields and unknown event `type`s (fields may be added within version 1; removals or meaning changes bump `version`).
- Numbers are JSON numbers. Times are seconds with millisecond precision; `rms` has 4 decimals.

## Lifecycle

1. Spawn the helper (no arguments). It prints `{"type":"ready","version":1,"pid":<int>}` before reading any command.
2. Send commands at any time. Commands are read in order. `list-devices`, `permissions`, `levels-only`, `start` and `stop` are handled in order. `request-permissions` and `prepare` run in the background, so a `stop` sent meanwhile is still handled at once.
3. At most **one session** (a `levels-only` or a `start`) runs at a time. Starting a second session while one runs returns error `busy`. Send `stop` and wait for `stopped` first.
4. Shutdown: closing stdin, `SIGTERM` or `SIGINT` stops the active session the same way `stop` does (the transcription is finalized and the file flushed). The helper then emits `stopped` with `reason: "shutdown"` and exits with code 0. To shut down cleanly, send `stop`, wait for `stopped`, then close stdin. If the helper is killed with `SIGKILL` or crashes, every final segment already written stays in the transcript file. Only provisional text is lost.

## Common fields

- `cmd` (string, required): the command name.
- `id` (string, optional): a correlation id. The helper echoes it on the direct response to that command (`devices`, `permissions`, `prepared`, `started`, `stopped`) and on any `error` that the command caused. Events that are not a direct response (`level`, `segment`, `assets`) never carry `id`.

## Sources

| `source`   | What it is                                                                                                  | UI label |
| ---------- | ----------------------------------------------------------------------------------------------------------- | -------- |
| `"mic"`    | The selected input device.                                                                                  | You      |
| `"system"` | Everything the Mac plays, captured from all processes with a Core Audio process tap. Works with headphones. | Them     |

The two sources are captured and transcribed separately. They are never mixed.

## Commands

### `list-devices`

```json
{ "cmd": "list-devices", "id": "1" }
```

Response:

```json
{
	"type": "devices",
	"id": "1",
	"devices": [
		{
			"id": "BuiltInMicrophoneDevice",
			"name": "MacBook Pro Microphone",
			"channels": 1,
			"sampleRate": 48000,
			"transport": "built-in",
			"isDefault": true
		}
	]
}
```

- `id`: the Core Audio device UID. It is stable across reboots for the same device. Pass it back as `micDeviceId`.
- `transport`: one of `built-in`, `usb`, `bluetooth`, `aggregate`, `virtual`, `continuity`, `display`, `thunderbolt`, `other`.
- `isDefault`: true for the current system default input. At most one device has it.
- Only devices with at least one input channel are listed.

### `permissions`

```json
{ "cmd": "permissions", "id": "2" }
```

Response:

```json
{ "type": "permissions", "id": "2", "mic": "granted", "system": "undetermined" }
```

- `mic`: `granted` | `denied` | `restricted` | `undetermined` | `unknown`
- `system` (the "System Audio Recording" permission): `granted` | `denied` | `undetermined` | `unknown`. The value is `unknown` when the OS cannot report it.

This command never shows a prompt. The values describe the **parent app** (see "Permissions and the parent app" below), not the helper binary.

### `request-permissions`

```json
{ "cmd": "request-permissions", "id": "3", "mic": true, "system": true }
```

- `mic`, `system` (boolean, default `true`): which prompts to request.
- The prompts appear in order: microphone first, then system audio. A prompt is only shown when that permission is `undetermined`. If a permission is `denied`, macOS shows no prompt. The UI must then send the user to System Settings:
  - Microphone: `x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone`
  - System audio: `x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture`
- When both prompts are resolved, the helper emits a `permissions` event with the new state and this `id`. This can take as long as the user leaves a prompt open. Apply no timeout shorter than a few minutes.
- Only send this command after the user's first explicit click on the feature.

### `prepare`

```json
{ "cmd": "prepare", "id": "4", "locale": "en-GB" }
```

Makes sure the on-device speech model for the locale is installed, downloading it if needed. It emits `assets` progress events, then `{"type":"prepared","id":"4","locale":"en-GB"}`, or `error` if it fails. `start` does the same thing itself, so `prepare` is optional. Use it to show the model download separately, before the first recording.

- `locale` (string, optional): a BCP-47 or ICU identifier (`en-US`, `en_GB`, `ro-RO`). Default: the user's current system locale. The helper resolves it to the nearest supported locale. The resolved tag is the one reported.

### `levels-only`

```json
{ "cmd": "levels-only", "id": "5", "micDeviceId": "BuiltInMicrophoneDevice" }
```

Starts a pre-recording source check. It captures both sources and emits `level` events only. Nothing is transcribed or written. Responds with `started` (`mode: "levels"`). It runs until `stop`.

- `micDeviceId` (string | null, optional): a device `id` from `list-devices`. If it is `null`, missing or `"default"`, the system default input is used.

### `start`

```json
{
	"cmd": "start",
	"id": "6",
	"micDeviceId": "BuiltInMicrophoneDevice",
	"outputPath": "/Users/me/Library/Application Support/UNTK Labs/transcripts/2026-12-15T14-00-06Z.jsonl",
	"locale": "en-GB"
}
```

Starts recording and transcribing.

- `outputPath` (string, required): an **absolute** path to the transcript file. Missing parent directories are created. If the file already exists it is opened in append mode. Use a new file for each recording.
- `micDeviceId`: as for `levels-only`.
- `locale`: as for `prepare`. The same locale is used for both sources.

Sequence: `assets` (one or more) → `started` (`mode: "record"`) → `level` and `segment` events until `stop` → `stopped`.

### `stop`

```json
{ "cmd": "stop", "id": "7" }
```

Stops the active session. In record mode it first finalizes both transcribers, so any last final segments are emitted and written **before** `stopped`. `stopped` is always the last event of a session. If no session is running, the reply is `{"type":"stopped","id":"7","reason":"not-running"}`.

A `stop` sent while `start` is still downloading assets cancels the start.

## Events

### `ready`

`{"type":"ready","version":1,"pid":12345}`. This is emitted once, first.

### `started`

```json
{
	"type": "started",
	"id": "6",
	"mode": "record",
	"startedAt": "2026-12-15T14:00:06.473Z",
	"transcriptPath": "/abs/path.jsonl",
	"locale": "en-GB",
	"sources": {
		"mic": { "deviceId": "BuiltInMicrophoneDevice", "name": "MacBook Pro Microphone" },
		"system": true
	}
}
```

- `mode`: `"levels"` | `"record"`
- `startedAt`: the wall-clock time (ISO 8601, UTC) of segment time `0`.
- `transcriptPath`, `locale`: present only in `record` mode. `transcriptPath` is `outputPath` as given.
- `sources.mic`: the device actually opened, or `null` if the microphone could not be opened. A non-fatal `error` with `source: "mic"` explains why.
- `sources.system`: `false` if the system tap could not be created. A non-fatal `error` with `source: "system"` explains why.
- The session starts if at least one source works. If neither works, the reply is a fatal `error` (`capture_failed`) followed by `stopped`.

### `level`

```json
{ "type": "level", "source": "system", "rms": 0.0855 }
```

- Emitted about 15 times per second per source while a session (`levels-only` or `start`) runs.
- `rms`: the linear RMS of the mono downmix over the last ~67 ms, from 0 to 1. A full-scale sine is about 0.707, and normal speech is usually 0.01–0.3. For a dB meter, use `20*log10(rms)`.
- `system` produces no audio while nothing is playing. During that time the helper emits `rms: 0` at the same rate. A muted or denied source also reads exactly `0`.

### `assets`

```json
{ "type": "assets", "locale": "en-GB", "state": "downloading", "progress": 0.42 }
```

- `state`: `"downloading"` | `"installed"`. `progress` runs from 0 to 1. While downloading it is emitted about twice a second. When the model is ready it is emitted once with `state: "installed"` and `progress: 1`, and this also happens when the model was already installed.

### `segment`

```json
{
	"type": "segment",
	"source": "system",
	"start": 3.934,
	"end": 7.774,
	"text": "The quarterly budget review is scheduled for Thursday afternoon.",
	"final": true
}
```

- `start`, `end`: seconds since `startedAt`, on one clock shared by both sources. Silent gaps in a source are accounted for, so times stay aligned with wall-clock time.
- `final: false` marks **provisional** text, which updates several times a second while someone speaks. Rule: **each new `segment` for a source replaces all provisional text currently shown for that source.** A `final: true` segment is committed text. It never changes and is appended to the transcript file at the moment it is emitted. After it, any remaining provisional text for that source is dropped until the next provisional segment arrives.
- `text` may be an empty string. An empty final is not written to the file.
- Segments of different sources interleave in arrival order. Final segments of one source arrive in increasing `start` order. To build a merged view, sort the finals of both sources by `start`.

### `error`

```json
{
	"type": "error",
	"id": "6",
	"code": "device_not_found",
	"message": "No input device with id XYZ",
	"fatal": false,
	"source": "mic"
}
```

- `fatal: true`: the session ended because of this error. A `stopped` with `reason: "error"` follows.
- `fatal: false`: informational. The session (if any) keeps running, possibly with a source missing.
- `source` (optional): `"mic"` | `"system"` when the error concerns one source.
- `message` is for logs and developers. Do not show it to users verbatim. Branch on `code`:

| code                       | meaning                                                                                    | typically fatal |
| -------------------------- | ------------------------------------------------------------------------------------------ | --------------- |
| `invalid_command`          | The line is not JSON, has no `cmd`, or the `cmd` is unknown.                               | no              |
| `busy`                     | A session is already running.                                                              | no              |
| `invalid_output_path`      | `outputPath` is missing, not absolute, or cannot be created or opened.                     | yes             |
| `device_not_found`         | `micDeviceId` is not a current input device. Recording continues without mic.              | no              |
| `no_input_device`          | The Mac has no input device.                                                               | no              |
| `mic_permission_denied`    | Microphone permission is denied or restricted. The mic will read silence.                  | no              |
| `system_permission_denied` | System audio recording is denied. The system source will read silence.                     | no              |
| `unsupported_format`       | The device delivers a non-float PCM format.                                                | no              |
| `capture_failed`           | One source failed to start (non-fatal), or no source could start (fatal).                  | either          |
| `system_tap_failed`        | The process tap or the aggregate device could not be created.                              | no              |
| `transcriber_unavailable`  | On-device transcription is unavailable (macOS < 26 or unsupported hardware).               | yes             |
| `locale_unsupported`       | No on-device model exists for the requested locale.                                        | yes             |
| `assets_failed`            | The model download failed (for example, offline on first use).                             | yes             |
| `transcriber_failed`       | The speech analyzer failed to prepare or start (fatal), or failed mid-session (non-fatal). | either          |
| `write_failed`             | Appending to the transcript file failed. The live `segment` events continue.               | no              |
| `coreaudio`                | Another Core Audio call failed.                                                            | no              |
| `start_failed`             | An unexpected failure during start.                                                        | yes             |

### `stopped`

```json
{
	"type": "stopped",
	"id": "7",
	"mode": "record",
	"transcriptPath": "/abs/path.jsonl",
	"reason": "requested"
}
```

- `reason`: `"requested"` (after `stop`), `"error"` (after a fatal `error`), `"shutdown"` (stdin closed or a signal), `"not-running"` (`stop` with no session).
- `transcriptPath`: present in `record` mode (also after an error, if the file had been opened).

## Transcript file

The file at `outputPath` is JSONL. Each line is one final segment, appended and `fsync`ed as soon as it is final:

```json
{
	"end": 7.774,
	"source": "system",
	"start": 3.934,
	"text": "The quarterly budget review is scheduled for Thursday afternoon."
}
```

The fields are the same as the `segment` event without `type` and `final`. Times are relative to that session's `startedAt`, so store `startedAt` next to the file. Lines appear in finalization order. Sort by `start` for display. A reader must tolerate a truncated last line after a crash.

## Permissions and the parent app

macOS attributes the helper's microphone and system-audio access to its **responsible process**: the app that spawned it (UNTK Labs.app, or Electron.app in `bun run dev`). The prompts name that app, the permission entries in System Settings belong to it, and `permissions` reports its state. The helper itself never appears in System Settings. See `README.md` for the Info.plist keys and entitlements the parent app needs.
