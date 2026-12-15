# untk-desktop

Electron shell around the hosted UNTK web apps (people, tasks, crm, docs, leads on `*.untklabs.com`). The shell never bundles app code: each app is loaded from its live https origin in its own `WebContentsView`, all sharing the persistent session partition `persist:untk` (each app keeps its People SSO refresh token in its own origin's localStorage). Apps send `X-Frame-Options: DENY`, so never use iframes/`<webview>`.

## Layout

- `src/main/apps.ts` app registry (origins overridable via `UNTK_<APP>_URL`)
- `src/main/shell.ts` window, per-app views (offset below the title strip on macOS), background preloading, cross-app navigation routing
- `src/main/notifier.ts` toast API (`notifier.show/dismiss`, optional `tone`, action and `timeoutMs`) used by deploy watcher, self-updater and Call Transcript
- `src/overlay/` + `src/preload/overlay.ts` the toast overlay renderer
- `src/main/titlebar.ts` + `src/titlebar/` + `src/preload/titlebar.ts` macOS title strip (hidden title bar, active app title, Call Transcript button)
- `src/main/renderer.ts` URLs of the local renderer pages (`src/<page>/index.html`); `src/shared/` types, tokens and icons shared by main and renderers
- `src/main/transcript/` Call Transcript (macOS only): `index.ts` session state machine and stop/save flow, `helper.ts` `untk-transcriber` process manager (`native/transcriber/PROTOCOL.md`), `popup.ts` setup window, `tray.ts` menu bar item, `records.ts` transcripts in `userData/transcripts`, plus the Docs client, auth, summary and document modules
- `src/transcript/` + `src/preload/transcript.ts` the setup popup renderer and its typed bridge (`TranscriptApi` in `src/shared/transcript.ts`)
- `native/transcriber/` Swift helper, built with `bun run build:transcriber` and shipped as `Contents/MacOS/untk-transcriber`; `build/entitlements.mac*.plist` add `audio-input`
- The People web app detects the shell via the `UNTKDesktop` user-agent token

## Workflow

- `dev` is the working branch; `main` is production (release builds are cut from `v*` tags on `main`). `main` only changes through a `dev` → `main` release PR.
- One feature = one branch from `dev` (`<type>/<kebab>`), in its own worktree, PR into `dev`. Never merge your own PR; the PO merges with a merge commit.
- Conventional commits; commit and push after each working step. Never bypass the pre-commit hook (oxlint, prettier, `tsc`).
- No explanatory comments. Keep the shell thin: no app-specific UI beyond the toast overlay, the macOS title strip, the Call Transcript popup and its menu bar tray.
- `bun install`, `bun run dev`, `bun run typecheck`, `bun run lint`.
