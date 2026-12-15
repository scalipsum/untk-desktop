# Call Transcript: design

Status: design for build, 15 December 2026. macOS only. Inputs: [discovery](../discovery/call-transcript.md), [helper protocol](../../native/transcriber/PROTOCOL.md), the existing toast overlay, and the UNTK Docs design system (read-only, `untk-docs/docs/design/design-system.md` and `src/index.css`).

Mockups (static HTML, open in a browser, dark by default, toggle in the corner, or append `?light`): start at [`call-transcript/index.html`](./call-transcript/index.html).

| File                                                     | Shows                                        |
| -------------------------------------------------------- | -------------------------------------------- |
| [`title-strip.html`](./call-transcript/title-strip.html) | The strip and its 13 button states, 2 themes |
| [`setup-popup.html`](./call-transcript/setup-popup.html) | Popup: 7 permission, 12 location, 10 ready   |
| [`tray.html`](./call-transcript/tray.html)               | Menu bar item, NSMenu states, icon assets    |
| [`toasts.html`](./call-transcript/toasts.html)           | Processing, saved, warning and error toasts  |
| [`document.html`](./call-transcript/document.html)       | Markdown template and how Docs renders it    |
| [`tokens.css`](./call-transcript/tokens.css), `mock.css` | Docs tokens used, and the component CSS      |
| [`assets/`](./call-transcript/assets/)                   | SVG sources of the tray icons and menu dot   |

## 0. Principles

- Docs visual language: Docs tokens (names kept, so they map 1:1), Inter Variable with the Docs system fallback, `text-sm` 14/20 weight 450 default, 1.5 px lucide icons, 28 px controls, one primary (orange) button per view, never white text on orange, error colour `destructive`.
- The popup is the only place that carries Docs styling. The strip is shell chrome and uses the macOS system font so it sits next to the traffic lights. Toasts keep the existing overlay palette.
- Everything the user does is explicit: nothing records until Record is pressed. Stop is one click.
- Copy is plain, sentence case, no exclamation marks, no emoji in UI.

## 1. Title strip

### Window changes

- `BaseWindow`: `titleBarStyle: 'hidden'`, `trafficLightPosition: { x: 14, y: 12 }`. The three lights are 12 px circles, 8 px apart; with y = 12 their centres sit at y = 19 (the strip's mid line) and x = 20, 40, 60. Verify on a real window; adjust y only.
- The strip is a `WebContentsView` of 38 px height at the top of the window (full width). App views and the overlay move to `y = 38`, height `contentHeight - 38`. Overlay bounds keep their bottom-right anchoring.
- The strip loads a small local page. Whole strip `-webkit-app-region: drag` (drag the window, double-click zooms); the button and its tooltip are `no-drag`.
- Strip title = `activeView.webContents.getTitle()` or the app name while loading.

### Geometry and style

| Property                 | Value                                                                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Height                   | 38, bottom border 1 px                                                                                                                                                              |
| Surface                  | Docs `sidebar`: dark `#202020`, light `#F9F8F7`. Border `sidebar-border`: dark `#2C2C2B`, light `#F0EFED`. Follows `nativeTheme.shouldUseDarkColors`                                |
| Window `backgroundColor` | dark `#202020`, light `#F9F8F7` (today `#1c1c1c`), so resizing never flashes                                                                                                        |
| Left inset               | 78 (reserves the lights)                                                                                                                                                            |
| Title                    | Centred in the free width, `-apple-system` 13/16, weight 600, `foreground` (dark `#F0EFED`, light `#2C2C2B`), one line, ellipsis, max width = strip width - 24 inside its grid cell |
| Right pad                | 10                                                                                                                                                                                  |
| Window not key           | Everything except the lights at 55% opacity (native behaviour), lights go grey                                                                                                      |

### The button

Idle: height 24, padding 0 8 0 6, `rounded-md` (6), lucide `video` 16 px (stroke 1.5) followed by the label "Call Transcript" (system font 12/16 weight 500), colour `muted-foreground` (dark `#9B9A97`, light `#6B6A66`), no fill. `aria-label="Call Transcript"`. The label is always visible, so idle has no tooltip.

| State (name)      | Look                                                                                                                                                                                                                                                                                                                                                                                                  | Behaviour                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `idle`            | as above                                                                                                                                                                                                                                                                                                                                                                                              | Click opens the popup                              |
| `hover`           | fill `accent` (dark white 5.5%, light brown 5%), icon and label `foreground`, instant (Docs: `hover:duration-0`)                                                                                                                                                                                                                                                                                      | -                                                  |
| `pressed`         | fill dark white 9.4%, light brown 9%                                                                                                                                                                                                                                                                                                                                                                  | -                                                  |
| `focus`           | 2 px `ring` outline (dark `#FE9900`, light `#C97A00`), offset 1                                                                                                                                                                                                                                                                                                                                       | Space / Enter activate                             |
| `setup-open`      | same as hover, held while the popup is open (`aria-expanded="true"`)                                                                                                                                                                                                                                                                                                                                  | Click closes the popup                             |
| `recording`       | Pill, height 24, min width 76, padding 0 10 0 8, `rounded-md`. Fill dark `rgb(217 45 45 / 20%)`, light `rgb(196 40 40 / 10%)`. Text/dot: dark `#FF7A7A`, light `#C42828`. Content: 8 px dot (`destructive-solid`, pulses opacity 1 to 0.35, 1.2 s) and elapsed time 12/16 weight 500 tabular-nums. `aria-label="Stop Transcribing, recording for 12:07"` (label updated each minute, not each second) | Click stops                                        |
| `recording-hover` | Fill dark 32%, light 18%. Content swaps to a 12 px filled square and "Stop" (same width, no jump). Tooltip "Stop Transcribing"                                                                                                                                                                                                                                                                        | -                                                  |
| `finishing`       | Pill, fill `accent`, 14 px spinner (`muted-foreground`, 0.8 s) and "Saving…", 12/16 weight 500, `muted-foreground`. `aria-busy="true"`, not clickable                                                                                                                                                                                                                                                 | From Stop until the helper's `stopped` (under 1 s) |
| `summarizing`     | Same pill, label "Saving…" (the strip does not show stages; the Tray menu does)                                                                                                                                                                                                                                                                                                                       | Haiku running                                      |
| `saving`          | Same pill, label "Saving…"                                                                                                                                                                                                                                                                                                                                                                            | Docs write                                         |
| `saved`           | Same pill, 14 px check in `--call-ok` (dark `#4CB782`, light `#438160`) and "Saved", text `foreground`. Shown 2 s, then `idle`                                                                                                                                                                                                                                                                        | Not clickable                                      |

While recording, the label is the elapsed timer; while stopping, summarizing or saving it is "Saving…". Elapsed time format: `0:07`, `12:07`, `1:02:15` (m:ss, then h:mm:ss from one hour). The pill keeps min width 76 so the title does not move; above that it grows to the left and the title yields.

Tooltip: Docs `tooltip` chip (dark `#191919` light theme / `#2F2F2F` dark theme, text `#F0EFED`, 12/22 weight 500, height 22, padding 0 8, `rounded-md`, `shadow-popover`). The strip view is only 38 px tall, so the tooltip is drawn inside it, to the left of the button, vertically centred, 8 px gap. It never needs to leave the view.

Reduced motion: no pulse, no spin (use static glyphs).

The button is not rendered on other platforms. If the helper reports `transcriber_unavailable` at first open, the popup shows the unsupported state (section 2a, `unsupported-os`); the button stays.

## 2. Setup popup

A separate window, 380 px wide, opened by the button. Docs popover look: `popover` surface, `rounded-xl` (12), `shadow-dialog`, padding 16, gap 14, Inter 14/20.

### Window

- `BrowserWindow`, `parent` = main window, `frame: false`, `transparent: true`, `hasShadow: true`, `resizable/minimizable/maximizable/fullscreenable: false`, `show: false` until ready. The body draws the 12 px radius; the native shadow follows the alpha edge (verify, else add a CSS shadow with 24 px of transparent padding).
- Placement: top = main window top + 42 (strip 38 + 4), right edge = main window right edge - 10. Clamp to the display.
- Height follows content, min 280, max 600, resized on every view change (no animation).
- Esc closes. Blur closes, except while a macOS permission prompt, the Docs auth window, or a download-in-progress dialog is open (those steal focus). Re-clicking the button closes it.
- Opening starts `permissions`, then (if allowed) `list-devices`, `prepare` and `levels-only`. Closing, Record, or a view that does not show meters sends `stop` for the levels session.
- Close button: 28 px ghost icon button at top 8 / right 8. Header: 16/24 weight 600, left padding 0, right padding 32.

Views: `permissions` (a), `ready` (c), `location` (b, pushed from c, Back returns). Flow: a is skipped when both are allowed; c is the home view; b is entered by "Save to".

### Shared controls (all from Docs)

| Control            | Spec                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Label              | `text-xs font-medium muted-foreground`, 12/16, 6 px below                                                                                            |
| Button default     | h 28, px 10, `rounded-md`, 14 weight 500, ring `shadow-button`, hover `accent`                                                                       |
| Button primary     | `primary` fill `#FE9900`, text `#242424`, hover `primary-hover`; `lg` is h 32 px 12                                                                  |
| Button `sm`        | h 24, px 8, 12 px text                                                                                                                               |
| Button disabled    | 50% opacity, no pointer events                                                                                                                       |
| Field / input      | h 32 (min), `rounded-md`, `field` fill, 1 px `input` ring (`shadow-input`), focus `shadow-input-focus`, invalid `shadow-input-invalid`, padding 0 10 |
| Chip               | h 24, `rounded-md`, `chip` fill + 1 px `chip-border`, 12 weight 500, padding 0 4 0 8, remove button 16 px                                            |
| Menu (device list) | `popover`, `rounded-menu` (10), `shadow-popover`, padding 4, items h 28 px 8, highlight `highlight`                                                  |
| Progress bar       | h 4, track `muted`, fill `indicator` (dark `#FE9900`, light `#C97A00`)                                                                               |
| Hint               | 12/16 `muted-foreground`, 14 px icon                                                                                                                 |
| Banner (error)     | `rounded-md`, padding 8 10, fill `destructive` 10% (dark 20%), 12/16 `foreground`, 14 px alert icon in `destructive`                                 |

### a. Permissions (`permissions`)

Shown only when `mic` or `system` is not `granted`. Re-checked (`permissions` command) on window focus and every 2 s while open.

Header "Allow audio access". Sub (12/16 muted): "Call Transcript listens on this Mac only. Audio is never uploaded or stored. Only the transcript is saved."

Two rows, each a card (`shadow-card`, `rounded-md`, padding 12, gap 12): 32 px tile (`muted` fill, `rounded-md`, 16 px icon `subtle-foreground`: `mic` and `volume-2`), then title 14/20 weight 500 and description 12/16 muted, then the right slot.

| Row          | Description                                            |
| ------------ | ------------------------------------------------------ |
| Microphone   | "Your side of the call, transcribed on this Mac."      |
| System Audio | "The other side of the call, transcribed on this Mac." |

| Row state (name) | Right slot / body                                                                                                                                                            | Helper value                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `undetermined`   | Button "Enable" (default, h 28). Sends `request-permissions` for that one source                                                                                             | `undetermined`, `unknown`              |
| `requesting`     | Disabled button, spinner and "Waiting…". The macOS prompt is open                                                                                                            | after click, until `permissions` event |
| `granted`        | 16 px check in `--call-ok` and "Allowed" (12 muted)                                                                                                                          | `granted`                              |
| `denied`         | Description replaced by "Turned off in System Settings. Turn it on, then come back." in `destructive`, plus `sm` button "Open System Settings" (external-link icon) under it | `denied`                               |
| `restricted`     | Description replaced by "Blocked by your Mac's administrator." in `destructive`, no action (microphone only)                                                                 | `restricted`                           |

Deep links: mic `x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone`, system audio `...?Privacy_AudioCapture`.

Below the rows: primary `lg` full width "Continue", disabled until both are `granted`; once both are granted the view advances by itself after 600 ms (the user sees both "Allowed"). Footer line, 12/16 muted, centred: "Each permission is requested only when you press Enable."

State `unsupported-os` (`transcriber_unavailable`, macOS below 26): header "Call Transcript", centred 32 px tile with an alert icon, "Not available on this Mac" (14 weight 500), "Call Transcript needs macOS 26 or later for on-device transcription." (12/16 muted), full-width default button "Close".

### b. Save location (`location`)

Header with a back chevron (28 px ghost icon, `margin-left: -6`) and "Save location". Sub: "Pick a folder to create a new document in it, or pick a document to write into."

Tree box: h 236, padding 4, `rounded-md`, `background` fill, `shadow-input`, scrolls (`scrollbar-thin`). Rows follow the Docs sidebar tree: h 30, 1 px gap, `rounded-md`, padding-left `8 + 8 x depth`, padding-right 8, 12 px chevron (right, rotates 90 on expand, 150 ms), 18 px icon (lucide `folder`, `file-text`, `muted-foreground`), label 14/20 `foreground`, ellipsis. Hover `highlight`. Selected: `row-selected` fill (orange 14%) and a 16 px check at the right. Data: `list_tree` (depth 1, lazily per expanded folder; whole tree capped at 400 entries by the server).

Row kinds:

- Folder: selectable. Meaning: a new document is created in it.
- Document created in this picker ("New" pill, 11/16 weight 500 on `muted`): selectable. Meaning: the transcript is written into it.
- Existing document: shown dimmed (50% opacity), not selectable, still expandable (a document can have children). Open decision 1.
- Virtual `Meetings` (root, "New" pill) when it does not exist yet: selected by default, created on first save (`create_folder`, no parent). If several root folders are titled "Meetings", the first by sort order wins.

Inline creation (footer buttons "New folder", "New document", both `ghost` `sm`, 14 px icons `folder-plus`, `file-plus`): inserts a row in the selected folder (root if the selection is `Meetings` that does not exist yet, which is created first), at child depth. The row has an input (h 24, `rounded-sm`, `field`, focus ring) with the text preselected: "Untitled folder" or "Untitled", and a `↵` kbd hint. Enter creates, Esc cancels, blur cancels if unchanged. The created node becomes the selection.

Footer: a summary line (12/16 muted, names in `foreground` weight 500) and the buttons row. Summary: "Saves as a new document in **Meetings**" (folder) or "Saves into **Weekly sync**" (document). Primary "Done" returns to c with the choice kept and remembered for next time (`localStorage`-like main-process setting).

States of this view (names for the coders):

| State (name)        | What the user sees                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loading`           | 6 skeleton rows (`muted`, `rounded-md`, pulse), summary "Loading your Docs…", Done disabled                                                                                 |
| `ready`             | Tree as above, Meetings selected                                                                                                                                            |
| `document-selected` | Selected row is a "New" document, summary "Saves into **name**"                                                                                                             |
| `creating-inline`   | Inline input row                                                                                                                                                            |
| `creating-pending`  | Row shows the typed name in `muted-foreground` and a 14 px spinner; summary "Creating…", Done disabled                                                                      |
| `create-error`      | Input stays, `shadow-input-invalid`, line under it (12/16 `destructive`): "Could not create the folder. Try again." (document: "Could not create the document. Try again.") |
| `empty`             | Only the Meetings row, then "Nothing else in Docs yet. Use New folder or New document below." (12/16 muted)                                                                 |
| `load-error`        | Centred: 32 px tile with alert icon, "Could not load your Docs", "Check your connection and try again.", button "Retry". Done disabled                                      |
| `docs-sign-in`      | Centred: doc icon, "Connect UNTK Docs", "Call Transcript saves each call as a document in Docs. Allow access once to continue.", primary "Connect Docs"                     |
| `docs-connecting`   | Spinner, "Waiting for Docs…", "Allow access in the window that just opened. Docs may say this app runs on your computer. That is expected.", link "Cancel"                  |
| `docs-expired`      | "Reconnect UNTK Docs", "Your Docs connection ended. Reconnect to keep saving calls.", primary "Reconnect"                                                                   |
| `docs-denied`       | Alert icon, "Access was not allowed", "Call Transcript cannot save calls without it.", primary "Try again"                                                                  |

The four `docs-*` states can occur on first use before the tree is ever loaded; the ready view (c) shows `docs-missing` for them.

### c. Ready: source check and details (`ready`)

Header "Call Transcript". Fields top to bottom:

1. **Save to**: a field-button, 16 px icon (`folder` or `file-text`), path label (`Meetings`, or `Clients / Acme`, or the document title) truncating, right meta "Created on first use" when Meetings does not exist, chevron. Opens b. When Docs is not connected the field shows "Not connected to UNTK Docs" with "Connect" at the right (state `docs-missing`).
2. **Between**: a free-text chip field (min h 32, chips wrap). Any name is accepted, including people outside the organisation; there is no org lookup. Type a name, Enter or comma makes a chip, Backspace on empty removes the last chip, paste splits on commas and newlines. Prefilled with the user's own name (the macOS account full name) as the first chip (removable). Placeholder "Add names, press Enter". Suggestions: names used in earlier recordings, kept locally in `userData/call-transcript.json` (most recent first, at most 30, case-insensitive de-duplication), shown as the input's native suggestion list and excluding names already chosen.
3. **Microphone**: field-button with `mic` icon, device name, right meta ("Default" or the transport: Bluetooth, USB, Display), chevron. Opens the menu: check on the current one, device name, meta. First item is always the system default. Changing it restarts `levels-only` with the new `micDeviceId`.
4. When a Bluetooth input is selected: hint (14 px bluetooth icon, `foreground`) "Bluetooth headsets lower audio quality. If the transcript is poor, pick the built-in microphone."
5. **Sound check**: two rows. Each: name 13 weight 500 ("Microphone", "System Audio") plus " · You" / " · Them" in muted weight 450, status at the right (12 muted), and a 6 px meter (`rounded-full`, track `muted`).
6. Hints: mic icon, "Say something to check your mic. Play any audio to check the call sound." Headphones icon, "Use headphones so your mic does not pick up the other side."
7. **Record**: primary `lg` full width, 16 px `video` icon and "Record".

Meter behaviour (from `level` events, about 15 Hz per source):

- `db = 20 x log10(max(rms, 1e-6))`; bar width = `clamp((db + 60) / 54, 0, 1)` (-60 dB empty, -6 dB full). Attack instant, release `v = max(new, v x 0.85)` per event. Fill `--call-ok` (dark `#4CB782`, light `#438160`). No transition on width. Track is the full width.
- Signal means `rms >= 0.003` (about -50 dB).
- Status text: no signal yet `Waiting for sound`; signal `Hearing you` (mic) / `Hearing the call` (system), colour `foreground`; no signal for 6 s `Not hearing your mic` / `Not hearing the call` in `destructive`, fill 2 px `faint-foreground`, and the hint becomes "Check the microphone above. Play something, or start the call first."
- Record is never blocked by a flat meter (the call may not have started). It is blocked only by the states below.
- Meters are `aria-hidden`; the status text is `role="status"` and announces changes only.

State names for c:

| State (name)        | What changes                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ready-silent`      | Both meters flat, "Waiting for sound"                                                                                                                                                                                                                                                                        |
| `ready-live`        | Meters moving, "Hearing ..."                                                                                                                                                                                                                                                                                 |
| `mic-menu`          | Device menu open                                                                                                                                                                                                                                                                                             |
| `no-signal`         | 6 s flat, `destructive` status and the hint above. Record still enabled                                                                                                                                                                                                                                      |
| `bluetooth-mic`     | Extra hint under the mic field                                                                                                                                                                                                                                                                               |
| `model-downloading` | A card above Sound check: "Speech model" and "42%" (12 tabular-nums), 4 px progress, "Downloading English (UK). One-time download, then transcription runs fully on this Mac." Record disabled. Driven by `assets` events (`progress` 0 to 1). Locale name from the resolved tag. Gone on `state: installed` |
| `model-failed`      | Same card: title and `sm` button "Retry", line in `destructive`: "Could not download the speech model. Connect to the internet and try again." Record disabled (`assets_failed`)                                                                                                                             |
| `docs-missing`      | Save to shows "Not connected...", Record disabled, caption under it (12/16 muted, centred) "Connect Docs to record."                                                                                                                                                                                         |
| `starting`          | Record pressed: button disabled, spinner and "Starting…". The popup closes when the helper sends `started`; the strip switches to `recording`                                                                                                                                                                |
| `start-failed`      | Banner at the top of the popup, Record available again                                                                                                                                                                                                                                                       |

`start-failed` copy by helper code:

| `code`                                   | Banner                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| `capture_failed` (fatal), `start_failed` | "Could not start recording. Check your microphone and system audio, then try again." |
| `transcriber_unavailable`                | "On-device transcription is not available on this Mac."                              |
| `locale_unsupported`                     | "Your language is not supported for on-device transcription yet."                    |
| `assets_failed`                          | "Could not download the speech model. Connect to the internet and try again."        |
| `invalid_output_path`, `write_failed`    | "Could not write the transcript on this Mac. Check your disk space."                 |

If a permission turns `denied` while the popup is open, the view returns to a.

## 3. Menu bar (Tray)

A `Tray` that exists only from `started` until the save is finished. macOS only. The menu is a native NSMenu, so its look is Apple's (the mockup is an approximation). Mockup: [`tray.html`](./call-transcript/tray.html).

### What Electron can render

- Image: `tray.setImage(nativeImage)` with a template image. 18 x 18 pt canvas, `callTemplate.png` (18 px) and `callTemplate@2x.png` (36 px), black with alpha, file name ending in `Template` (or `setTemplateImage(true)`). Same glyph as the strip button (lucide `video`, stroke 1.75 on a 24 grid scaled to 18). Sources: `assets/tray-call.svg` (outline) and `assets/tray-call-recording.svg` (body filled). PNG export is a build step for the coders (no raster tool was available here).
- Title next to the icon: `tray.setTitle('12:07', { fontType: 'monospacedDigit' })`, updated every second. Colour cannot be set (the system draws it), and neither can the icon colour, so "recording" is signalled by the filled glyph plus the running time.
- Menu: `tray.setContextMenu(Menu.buildFromTemplate(...))`, rebuilt only on a phase change. An open NSMenu does not re-render, so the timer is never in a menu item. A first item may carry a small red dot as a normal, non-template 8 pt `nativeImage` (`assets/menu-dot.svg`, `#FF3B30`, `@2x`).
- No click handler other than the menu (a click opens it).

### States (name, icon, title, menu)

| State (name)  | Icon    | Title (monospaced digits) | Menu                                                                                          |
| ------------- | ------- | ------------------------- | --------------------------------------------------------------------------------------------- |
| `recording`   | filled  | `12:07`                   | "Recording to Meetings" (disabled, red dot), separator, **Stop Transcribing**, Open UNTK Labs |
| `stopping`    | outline | `Stopping…`               | "Stopping…" (disabled), separator, Open UNTK Labs                                             |
| `summarizing` | outline | `Saving…`                 | "Summarizing…" (disabled, no icon), separator, Open UNTK Labs                                 |
| `saving`      | outline | `Saving…`                 | "Saving to Docs…" (disabled), separator, Open UNTK Labs                                       |
| `saved`       | outline | `Saved`                   | **Open in Docs**, Open UNTK Labs. The item is removed after 5 s                               |
| `error`       | -       | -                         | The Tray is removed at once; the error toast carries the message                              |

"Recording to X": X is the destination title, truncated to 28 characters with an ellipsis. Elapsed time format as in section 1. Stop Transcribing has no accelerator. "Open UNTK Labs" focuses the window. "Open in Docs" opens the new document in the Docs view.

## 4. After stop: toasts

The existing overlay toast, unchanged in size and palette (64 px high, 10 px radius, 8 px dot, 13 px weight 500 title, orange `#ff9500` action with `#1c1c1c` text, 24 px close). Mockup: [`toasts.html`](./call-transcript/toasts.html).

Extensions to `Notice` (all optional, defaults keep today's behaviour):

- `tone`: `info` (default, orange dot) | `progress` | `success` | `warning` (orange dot) | `error`
- `actionLabel`: becomes optional; no action means no button
- `timeoutMs`: auto-dismiss

Dot colours: `success` dark `#4CB782`, light `#438160`; `error` dark `#FF7A7A`, light `#C42828`; `warning` and `info` keep `#ff9500`; `progress` replaces the dot with a 12 px spinner (2 px ring `border` colour, top arc `#ff9500`, 0.8 s, `margin: 0 -2px`) and hides the close button.

All toasts of this feature use the key `call-transcript`, so each replaces the previous one in place.

| State (name)       | Tone       | Title (keep within about 28 characters, the action must fit) | Action          | Notes                                                                                                                                     |
| ------------------ | ---------- | ------------------------------------------------------------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `processing`       | `progress` | Saving your call to Docs…                                    | none            | Shown from Stop until replaced. Strip and Tray show the stage labels                                                                      |
| `saved`            | `success`  | Call saved to Meetings (or "...to Weekly sync")              | Open in Docs    | 15 s                                                                                                                                      |
| `saved-no-summary` | `warning`  | Saved without a summary                                      | Open in Docs    | Haiku failed. The document has "Summary unavailable." under Summary. 15 s                                                                 |
| `error-save`       | `error`    | Could not save the call to Docs                              | Retry           | The transcript file stays on disk. Retry re-runs summary and save. Persists                                                               |
| `error-auth`       | `error`    | Docs access ended                                            | Reconnect       | Opens the auth window, then saves                                                                                                         |
| `error-capture`    | `error`    | Recording stopped                                            | Save transcript | Fatal helper error after start. Saves what was transcribed, then runs the normal flow                                                     |
| `source-lost`      | `warning`  | Lost the microphone. Still recording the call.               | none            | Non-fatal helper error (`device_not_found`, `system_tap_failed`): recording continues, the lost source is named ("system audio" likewise) |
| `silence`          | `info`     | No audio for 10 minutes                                      | Stop            | Both sources silent 10 min: a prompt, never a silent stop. Also on system sleep: stop and save                                            |

The `saved` action opens Docs in the shell at the document URL (`structuredContent.url`) and dismisses the toast.

## 5. Docs document template

Mockup: [`document.html`](./call-transcript/document.html). Exactly the discovery template, with one correction: the title and the "Between" line use the same name order (chip order), which the discovery examples did not.

**Node title:** `<names in chip order, comma separated> – <YYYY-MM-DD HH:mm>`, en dash with spaces, local time of the start. No names: `Call – 2026-12-15 14:30`. Example: `Vlad Bibire, Jane Doe – 2026-12-15 14:30`. Icon `🎙️`. Parent: the chosen folder (default root `Meetings`). When the target is a document made in the picker, its title stays as typed unless it is still "Untitled", then it is renamed to the title above (`rename_node` equivalent).

**Body** (no `# Title` line; the first three lines end with two spaces so they stay separate lines):

```markdown
**Between:** Vlad Bibire, Jane Doe  
**Date:** Tuesday 15 December 2026, 14:30  
**Duration:** 42 min

## Summary

- Agreed to ship the pilot to two customers in January
- **Action:** Jane sends the revised pricing by Friday
- Open question: who owns the migration plan?

## Transcript

**[00:00:03] You:** Hi Jane, thanks for joining.

**[00:00:07] Them:** Hi, happy to be here.

**[00:01:12] You:** Let's start with the timeline.
```

Rules (from discovery, restated for the builders):

- Header labels are exactly `Between:`, `Date:`, `Duration:`. Date is `Weekday D Month YYYY, HH:mm` (English, locale independent). Duration is `42 min`, `1 h 05 min` from one hour, `under 1 min` below a minute. "Between" is omitted when no names were given.
- `## Summary` is a flat bullet list of 3 to 10 bullets (Haiku), action items prefixed `**Action:**`, no headings inside. Without a summary: the single line `Summary unavailable.`
- `## Transcript`: one paragraph per turn, `**[HH:MM:SS] You:** text`, or `MM:SS` under an hour (`**[05:12] Them:** ...`). `You` is the microphone, `Them` is system audio. Merge consecutive final segments of one source that start within a few seconds. Timestamp = segment `start` seconds since `startedAt`, `HH:MM:SS`.
- Escape all user and transcript text (leading `#`, `-`, `>`, `|`, `1.`, backticks, `*`, `_`, `<aside` and similar tags, `[@..](..)`) and neutralise `<`.
- Above about 180,000 characters: `create_document` with the header, summary and the first part, then `update_document` with `mode: "append"` for the rest.

## 6. State inventory (everything the coders must build)

- **Strip button:** `idle`, `hover`, `pressed`, `focus`, `setup-open`, `recording`, `recording-hover`, `finishing`, `summarizing`, `saving`, `saved`; plus strip `window-inactive` and `narrow`.
- **Popup, permissions:** `undetermined`, `requesting`, `granted`, `denied`, `restricted` per row; all-granted `continue`; `unsupported-os`.
- **Popup, location:** `loading`, `ready`, `document-selected`, `creating-inline`, `creating-pending`, `create-error`, `empty`, `load-error`, `docs-sign-in`, `docs-connecting`, `docs-expired`, `docs-denied`.
- **Popup, ready:** `ready-silent`, `ready-live`, `mic-menu`, `no-signal`, `bluetooth-mic`, `model-downloading`, `model-failed`, `docs-missing`, `starting`, `start-failed`.
- **Tray:** `recording`, `stopping`, `summarizing`, `saving`, `saved`, removed on error.
- **Toasts:** `processing`, `saved`, `saved-no-summary`, `error-save`, `error-auth`, `error-capture`, `source-lost`, `silence`.
- **Session phases** (one state machine drives strip, Tray and toasts): `idle`, `recording`, `stopping`, `summarizing`, `saving`, `saved`, `failed`.

| Phase         | Strip pill    | Tray          | Toast        |
| ------------- | ------------- | ------------- | ------------ |
| `idle`        | idle button   | none          | none         |
| `recording`   | `recording`   | `recording`   | none         |
| `stopping`    | `finishing`   | `stopping`    | none         |
| `summarizing` | `summarizing` | `summarizing` | `processing` |
| `saving`      | `saving`      | `saving`      | `processing` |
| `saved`       | `saved` (2 s) | `saved` (5 s) | `saved`      |
| `failed`      | `idle`        | removed       | `error-*`    |

## 7. Open decisions

1. **Existing documents as targets.** The brief says a picked document receives the transcript "into that newly created document". This design makes only documents created in the picker selectable and dims every existing one, so no user content can be overwritten. Alternative: allow existing empty documents (needs a read to prove they are empty) or append to a chosen document. Needs a PO call.
2. **Strip theme.** The strip follows the system appearance (dark `#202020`, light `#F9F8F7`), while the window background is fixed dark today. Alternative: strip always dark, matching `backgroundColor` and the overlay.
3. **Tooltip placement** is to the left of the button inside the 38 px strip. A below-the-button tooltip would need the strip view taller than 38 px.
4. **Prefilled "Between"** with the member's own name, which also puts it in the document title. Drop the prefill if titles should name only the others.
5. **`Notice` extension** (`tone`, optional action, `timeoutMs`) is a small change to `notifier.ts` and the overlay; the alternative is a separate toast channel for this feature.
6. **Popup transparency and native shadow** on a frameless transparent window should be checked on a real macOS build before committing to the 12 px radius.
7. **Tray PNGs** must be exported from the SVG sources (no raster tool was available).
