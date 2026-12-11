# untk-desktop

Electron shell around the hosted UNTK web apps (people, tasks, crm, docs, leads on `*.untklabs.com`). The shell never bundles app code: each app is loaded from its live https origin in its own `WebContentsView`, all sharing the persistent session partition `persist:untk` (each app keeps its People SSO refresh token in its own origin's localStorage). Apps send `X-Frame-Options: DENY`, so never use iframes/`<webview>`.

## Layout

- `src/main/apps.ts` app registry (origins overridable via `UNTK_<APP>_URL`)
- `src/main/shell.ts` window, per-app views, background preloading, cross-app navigation routing
- `src/main/notifier.ts` toast API (`notifier.show/dismiss`) used by deploy watcher and self-updater
- `src/overlay/` + `src/preload/overlay.ts` the toast overlay renderer
- The People web app detects the shell via the `UNTKDesktop` user-agent token

## Workflow

- `dev` is the working branch; `main` is production (release builds are cut from `v*` tags on `main`). `main` only changes through a `dev` → `main` release PR.
- One feature = one branch from `dev` (`<type>/<kebab>`), in its own worktree, PR into `dev`. Never merge your own PR; the PO merges with a merge commit.
- Conventional commits; commit and push after each working step. Never bypass the pre-commit hook (oxlint, prettier, `tsc`).
- No explanatory comments. Keep the shell thin: no app-specific UI beyond the toast overlay.
- `bun install`, `bun run dev`, `bun run typecheck`, `bun run lint`.
