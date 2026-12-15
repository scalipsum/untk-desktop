# Call Transcript: discovery

Status: research, 15 December 2026. Scope: macOS only, UNTK Desktop only. Capture and speech-to-text on device (Swift helper, covered elsewhere). Docs is reached only through its existing MCP server; `untk-docs` is not changed.

Code references are `untk-docs:<path>:<line>` against `untk-docs` `dev` at `5a778fe`.

## 1. Granola as a UX reference

Public sources only, no account: the [Granola help center](https://docs.granola.ai/help-center/taking-notes/transcription), [first-time setup](https://docs.granola.ai/help-center/getting-started/setting-up-granola-for-the-first-time), [speaker attribution](https://docs.granola.ai/help-center/taking-notes/speaker-attribution), [transcription troubleshooting](https://docs.granola.ai/help-center/troubleshooting/transcription-issues), [AI enhanced notes](https://docs.granola.ai/help-center/taking-notes/ai-enhanced-notes), and reviews. Anything marked "not documented" was not found.

### What Granola does

| Topic                 | Finding                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start                 | Only with an explicit user action: open or click a meeting note, or "+ New Note" / "Quick Note" for ad-hoc calls. "Granola never transcribes a meeting in the background unless you've opened a note for it." No bot joins the call.                                                                                                                |
| Stop                  | A stop button next to the audio bars, which acts as pause; "Resume" appends to the same transcript, also after the meeting ended. Auto-stop on detected call end, 10 minutes without speech, or computer sleep. Docs advise pressing stop for ad-hoc calls and between back-to-back calls.                                                          |
| Recording indicator   | Green animated audio bars in the note header while capturing. When another app is in front, a floating "live meeting indicator" on the right edge of the screen returns you to the note (can be switched off in settings). A menu bar recording control is not documented; the official pages do not mention one.                                   |
| Mic vs system audio   | Two streams. Transcript bubbles: green "You" = microphone (includes anyone in the same room), gray = system audio (the other participants). Without speaker tags the labels are "Me" and "Them". Granola cannot isolate one app, it takes the whole system stream.                                                                                  |
| Headphones            | Not required. Docs say a headset helps in noisy rooms. Without headphones the same words can appear in both bubbles (documented for Teams on Windows). Bluetooth headset mics drop audio quality, so Granola lets you pick the built-in mic instead (Transcription settings > Microphone; Auto follows the meeting app's mic).                      |
| Level feedback        | No dedicated audio test at onboarding; the audio bars while recording and the presence of both bubble colours are the check ("if green is missing it isn't hearing your mic; if gray is missing it isn't hearing your meeting app"). A demo meeting is the only trial run.                                                                          |
| Permission onboarding | macOS only: onboarding has two buttons, "Enable Microphone" and "Enable System Audio", then the user clicks Allow on each macOS prompt. Explanation is one line: lets Granola "transcribe meetings on your device". Troubleshooting says both Microphone and "Screen & System Audio Recording" must be on in System Settings. Requires macOS 14.2+. |
| Audio retention       | Transcribes in real time on macOS and does not store meeting audio; only the transcript is kept.                                                                                                                                                                                                                                                    |
| Notes and summary     | Four inputs: the user's private notes, the transcript, calendar event context and the user's profile. Output follows a template (sections such as key points, decisions, action items). Each summary point links to transcript quotes; clicking opens the Transcript tab at that spot. Notes can be regenerated or re-templated.                    |
| Transcript view       | Separate Transcript tab, chat-bubble layout, speaker name above each turn.                                                                                                                                                                                                                                                                          |
| Speaker labels        | Default is only Me / Them (source-based). Real names ("speaker tags") only for Google Meet, Zoom and Teams, taken from the meeting app's participant names. Known limits: a shared room device collapses everyone into one speaker; overlapping speech is misattributed; labels do not retroactively apply.                                         |

### Recommendations for our flow

1. **Explicit start, never ambient.** Recording begins only from the popup's Record button. No auto-detect, no auto-start, nothing at app launch. This matches both our requirement and Granola's trust model.
2. **Ask for permissions on first use, with a pre-explainer.** First click on "Call Transcript" shows a short in-popup step ("Microphone" and "System Audio", one line each: audio is processed on this Mac and never uploaded) with an Enable button per permission, then triggers the macOS prompt. Mirror Granola's two-button layout. Show a recovery state with a "Open System Settings" deep link when a permission is denied, because Granola's own troubleshooting shows this is the most common failure.
3. **Source check before Record is better than Granola's.** Granola has no pre-flight test. Our popup already plans a mic picker and live level meters; keep Record disabled (or warn) while the system-audio meter is flat, and echo Granola's diagnostic wording ("not hearing your mic" / "not hearing the call").
4. **Mic picker defaults.** Default to the system default input; make the choice explicit so users on Bluetooth headsets can pick the built-in mic (Granola's documented fix for degraded quality).
5. **Headphones hint, not a gate.** One line under the meters: "Use headphones so the other side is not picked up by your mic." Without headphones the mic stream contains the call audio and "You" lines will duplicate "Them" lines; consider echo suppression or dropping near-duplicate lines in the helper (open item for the Swift spike).
6. **Labels: ship You / Them.** Source-based labels are all Granola offers outside Meet/Zoom/Teams and are exactly what the two-stream design gives us. The "Between:" field supplies real names; do not attempt diarisation inside "Them" in v1. When "Between" has exactly two people, rendering "Them" as the other person's name is an optional polish. Note the known limit (several remote speakers all become "Them") in the UI help text.
7. **Menu bar (Tray) is our differentiator.** Granola shows the indicator in-window and as a floating pill. Our menu bar widget (elapsed time + "Stop Transcribing") fits the flow better for a shell app whose window may be on another app. Keep the title as the elapsed timer, add a red dot, and provide only Stop (plus "Open UNTK Labs"). No pause in v1.
8. **Stop is explicit; add a safety net.** Stop only on user action, plus a Granola-style inactivity guard (prompt, not silent stop, after about 10 minutes of silence on both streams) and stop on sleep.
9. **Output layout.** One document: header (Between / date / duration), Summary (bullets) first, Transcript last, timestamped, matching Granola's "summary on top, transcript one level away". Granola's per-point links back into the transcript are out of scope for v1.
10. **Do not store audio.** Granola's "transcript only, no audio at rest" is a trust feature; keep the same promise and say it in the permission explainer.

## 2. Docs MCP integration

The desktop talks to Docs' own MCP server. Everything below is already deployed; nothing needs a Docs change.

### Endpoints and URLs

- Public MCP URL (production): `https://docs.untklabs.com/mcp`. Vercel rewrites `/mcp`, `/.well-known/oauth-*`, `/.well-known/openid-configuration`, `/register`, `/authorize`, `/token`, `/revoke` to the production Convex HTTP site `https://quirky-beagle-338.eu-west-1.convex.site` (`untk-docs:vercel.json:16-46`; decision in `untk-docs:docs/decisions.md:59`). `MCP_PUBLIC_URL` is the single source for every advertised URL, falling back to `CONVEX_SITE_URL` (`untk-docs:convex/lib/agent/urls.ts:3-14`).
- Convex site URL pattern: `https://<deployment>.<region>.convex.site` (regional, here `eu-west-1`). Dev deployment `gallant-dotterel-427` answers at `https://gallant-dotterel-427.eu-west-1.convex.site` (verified: its authorization-server metadata responds). On dev the issuer is that `.convex.site` URL, not `docs.untklabs.com`, and `/authorize` redirects to the consent page at `SITE_URL` (default `http://localhost:5176`, `urls.ts:16-18`), so a dev run needs the dev `SITE_URL` to point somewhere the desktop can load.
- Desktop should read the app origin from the existing `UNTK_DOCS_URL` override (`src/main/apps.ts`) and discover everything else from metadata rather than hard-coding paths.
- Verified live on 15 Dec 2026: `POST https://docs.untklabs.com/mcp` without a token returns `401` with `WWW-Authenticate: Bearer resource_metadata="https://docs.untklabs.com/.well-known/oauth-protected-resource"`.

### OAuth

Standard MCP authorization flow (OAuth 2.1, PKCE, public client).

| Item                      | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery                 | `GET /.well-known/oauth-protected-resource` (and `/mcp` suffix variant) returns `{resource: <mcpUrl>, authorization_servers: [<base>], scopes_supported: ["docs"], bearer_methods_supported: ["header"]}`; `GET /.well-known/oauth-authorization-server` (also served at `/.well-known/openid-configuration`) lists endpoints (`untk-docs:convex/agent/oauthHttp.ts:92-124`, routes `447-467`).                                                                                                                                                                                                                                                       |
| Endpoints                 | `/authorize` (GET), `/token`, `/register`, `/revoke` (POST) on the same origin as the MCP URL. CORS `*` on the OAuth endpoints (`oauthHttp.ts:30-35`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Dynamic registration      | Yes, RFC 7591, `POST /register` with JSON. `redirect_uris` (1 to 10) must all be allowed; `token_endpoint_auth_method` may be `none` (public client, no secret returned); grant types `authorization_code` and optionally `refresh_token`; response type `code` (`untk-docs:convex/lib/agent/oauth.ts:91-148`, handler `oauthHttp.ts:272-316`). Rate limit 10 burst, 20/hour per IP (`untk-docs:convex/lib/agent/rateLimits.ts:7-8`). Register once, persist `client_id`.                                                                                                                                                                             |
| Client metadata documents | Supported only for `https://claude.ai` and `https://claude.com` client ids (`oauth.ts:16,150-161`). Not usable for the desktop, use DCR.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PKCE                      | Mandatory, `S256` only; verifier 43 to 128 chars of `[A-Za-z0-9-._~]`, challenge 43 chars base64url (`oauth.ts:196-205`; authorize check `oauthHttp.ts:355-361`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Scope / resource          | Single scope `docs`. If `resource` is sent it must equal the MCP URL (`https://docs.untklabs.com/mcp`), otherwise `invalid_target` (`oauthHttp.ts:362-364`, `389-391`). Send it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Redirect URIs             | Allowed: exactly `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, or an `http:` URI whose host is `127.0.0.1`, `localhost`, `0.0.0.0` or `[::1]`; no fragments, max 2000 chars (`oauth.ts:11-14,47-55`, `lib/shared/loopback.ts:1`). **Custom schemes (`untk://`) are rejected** (verified live: `invalid_redirect_uri`). Loopback matching ignores the port: register `http://127.0.0.1/callback`, then authorize with `http://127.0.0.1:<any port>/callback`; host string and path must match the registered one, so `localhost` does not match `127.0.0.1` (`oauth.ts:57-68`, test `oauth.test.ts:163-168`). |
| Access token              | Opaque `untk_at_...`, `expires_in: 3600` (1 hour) (`oauth.ts:4`, `oauthHttp.ts:252-260`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Refresh token             | Opaque `untk_rt_...`, 30 days, sliding (each refresh resets the 30 days). **Rotated on every refresh**; the previous token is accepted for a 2 minute grace window, after which reuse revokes the whole grant (`oauth.ts:5,8`; `untk-docs:convex/agent/oauthStore.ts:164-215`). Authorization codes: 5 minutes, single use; reusing one also revokes the grant (`oauth.ts:7`, `oauthStore.ts:124-127`). Pending authorization requests live 10 minutes (`oauth.ts:6`).                                                                                                                                                                                |
| Token request             | `POST /token`, form-encoded or JSON; `authorization_code` needs `code`, `code_verifier`, `client_id`, and `redirect_uri` equal to the authorize request; `refresh_token` needs `refresh_token`, `client_id` (`oauthHttp.ts:383-427`).                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Revocation                | `POST /revoke` with `token` and `client_id` (`oauthHttp.ts:429-445`). Users also see and revoke grants in Docs Settings > Connections (`untk-docs:convex/agent/oauth.ts:80-129`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Member status             | Tokens stop working when the member is deactivated (`untk-docs:convex/agent/auth.ts:73`; `oauthTokens.ts:22-23`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Fallback that avoids OAuth: personal API tokens (`untk_` prefix, created in Docs Settings > Connections, no expiry, revocable) are accepted by the same `/mcp` endpoint (`untk-docs:convex/agent/tokens.ts:39-64`, `auth.ts:8,39-42`). Not recommended for a shipped app (user pastes a long-lived secret), but useful for local dev testing.

### Consent page

- `/authorize` creates an authorization row and 302s to `${SITE_URL}/oauth/consent?request=<id>`; in production that is `https://docs.untklabs.com/oauth/consent?request=<id>` (`oauthHttp.ts:366-380`). It is a normal Docs SPA route, not a Convex page (`untk-docs:src/routes/oauth.consent.tsx`).
- It sits behind `AuthGuard`. A signed-out user is sent to People sign-in; a user already signed in to Docs sees the consent screen directly (`untk-docs:src/app/AuthGuard.tsx`, `src/features/connections/ConsentPage.tsx:32-121`).
- Sign-in state lives in the Docs origin's `localStorage` (People SSO refresh token, `untk-docs:src/features/auth/peopleAuth.ts:56-68`). The desktop shell keeps all apps in the `persist:untk` partition (`src/main/shell.ts:9`). So if the consent page is opened in a window **using the same partition** and the user has ever used Docs in the shell, it is **one click**: "Allow access". If the user was never signed in to Docs, the sign-in redirect happens first (then one more click).
- There is no auto-approve: the user must always press "Allow access" (`ConsentPage.tsx:105-107`). For loopback redirects Docs additionally shows a red warning, "This app runs on a computer, not on claude.ai. Allow it only if you started this connection yourself" (`ConsentPage.tsx:96-102`). Expected, cannot be suppressed without a Docs change. The screen names the client by its DCR `client_name` (use "UNTK Labs"), so choose it carefully.
- On approve, the SPA does `window.location.assign(redirectTo)` where `redirectTo` is `redirect_uri?code=...&state=...&iss=<issuer>` (`untk-docs:convex/agent/oauth.ts:63-72`, `src/lib/platform/index.ts:41-43`). On deny it redirects with `error=access_denied`.

**Desktop wiring consequence.** `src/main/shell.ts:116-130` cancels any `will-navigate` to a non-UNTK host and opens http(s) URLs in the system browser. A loopback redirect inside a normal app view would therefore leave the app. Use a dedicated auth window (`BrowserWindow` on the `persist:untk` partition, own handlers) and either (a) intercept `will-navigate`/`will-redirect` to `http://127.0.0.1:<port>/callback`, `preventDefault()`, read `code`/`state`/`iss` from the URL and close the window, with no listening socket; or (b) run a one-shot loopback HTTP server on an ephemeral port. Option (a) is simpler and avoids a local port; verify in dev that Electron fires `will-navigate` for `window.location.assign` to an unreachable loopback URL (it should; if not, fall back to (b)). Always check `state` and `iss`.

### MCP transport

- Streamable HTTP in its stateless JSON form: `POST https://docs.untklabs.com/mcp`, `Authorization: Bearer <access token>`, `Content-Type: application/json`. Responses are plain `application/json`, never SSE; `GET` and `DELETE` return 405; there is no `Mcp-Session-Id` (`untk-docs:convex/http.ts:44-47`, `convex/agent/mcp.ts:168-222`).
- JSON-RPC 2.0 over that single endpoint, optionally batched (up to 20, body max 1 MiB). Protocol versions accepted: `2025-11-25`, `2025-06-18`, `2025-03-26` (`mcp.ts:9-12`); `MCP-Protocol-Version` header optional. Methods: `initialize`, `ping`, `tools/list`, `tools/call`; notifications return 202 (`mcp.ts:103-156`). `initialize` is not required before `tools/call` (stateless), though a client may do it once.
- Call shape:

```json
{
	"jsonrpc": "2.0",
	"id": 1,
	"method": "tools/call",
	"params": {
		"name": "create_document",
		"arguments": { "parent_id": "<id>", "title": "...", "markdown": "..." }
	}
}
```

- Result: `{content:[{type:"text",text:"Created document \"T\" at /Meetings/T (id ...).\nOpen: <url>"}], structuredContent:{id,kind,title,path,url,version,warnings}, isError?}`. Tool failures come back as `isError: true` with a message, not as JSON-RPC errors (`untk-docs:convex/agent/tools.ts:54-62,95-111,560-584`).
- Errors to handle: `401` with `WWW-Authenticate ... error="invalid_token"` means refresh then retry once (`mcp.ts:64-80`); `429` with `Retry-After`; per-token limits 120 calls/min and 30 writes/min (`rateLimits.ts:5-6`).
- **Tool names are unprefixed on Docs' own server**: `list_tree`, `create_folder`, `create_document`, `update_document`, `list_members`, `search`, ... The `docs_`-prefixed names (`docs_list_tree`, ...) seen in Claude's "UNTK Labs" connector belong to a separate People-hosted gateway (Docs only serves it HMAC-signed at `/people/v1/mcp`, `untk-docs:convex/http.ts:100-113`, not reachable by the desktop). Call the unprefixed names against `https://docs.untklabs.com/mcp`. Fetch `tools/list` at runtime and match by name if you want to be defensive.

### Tool input schemas

All arguments are snake_case; unknown arguments are rejected (`tools.ts:549-558`). Ids are Convex ids returned by the tools (an app URL is also accepted where an `id` is taken).

`list_tree` (`tools.ts:131-189`), read-only:

```json
{ "parent_id": "string (max 500), optional", "depth": "integer 1-10, default 3" }
```

Returns an outline plus `structuredContent: {root, nodes:[{id, kind: "folder"|"document"|"file", title, parentId|null, depth}], omitted}`. Without `parent_id` it lists the whole workspace; capped at 400 entries (`omitted` counts the rest, `untk-docs:convex/agent/read.ts:14,100-110`). To find "Meetings": call with `depth: 1`, match `kind == "folder"` and `title == "Meetings"` at `parentId == null`; to browse children call with `parent_id` and `depth: 1`. There is no lookup by path or name, so matching is client-side. Titles are not unique, so decide which duplicate wins (first by sort order).

`create_folder` (`tools.ts:366-388`):

```json
{
	"parent_id": "string|null, optional (omit/null = top level)",
	"title": "string 1-500",
	"icon": "single emoji, optional"
}
```

`create_document` (`tools.ts:390-416`, handler `untk-docs:convex/agent/write.ts:107-132`):

```json
{
	"parent_id": "string|null, optional",
	"title": "string 1-500",
	"markdown": "string, optional, max 200000 chars",
	"icon": "single emoji, optional"
}
```

A document can also be a parent. Do not repeat the title as a `# Title` line (a leading `# Title` equal to the node title is stripped on create and on replace, but the server instructions say to omit it). `update_document` takes `{id, markdown, mode: "append"|"replace"}` and is the tool for long transcripts beyond 200k characters or for re-writing (`tools.ts:418-448`).

Behaviours that matter:

- `create_folder` and `create_document` are **not idempotent**: calling twice makes duplicates. After a failed or timed-out call, `list_tree` before retrying.
- Writes are attributed to the connected member, appear live in the Docs app, and are never deletable through MCP (`mcp.ts:17-28`).
- The parent folder must exist and be live; otherwise a `NOT_FOUND` tool error comes back.
- A 2-hour call is about 20k words, roughly 120 to 150k characters, so one `create_document` normally suffices. Guard at ~180k characters and split into `create_document` (header, summary, first part) plus `update_document` append calls.

### Markdown the parser supports

Parser: `fromMarkdown` in `untk-docs:convex/lib/shared/markdown`, called through `parseDocumentMarkdown` (`untk-docs:convex/lib/agent/markdown.ts:27-44`). The dialect spec served to clients is `untk-docs:convex/lib/agent/dialect.ts:15-25`:

- Headings `#` to `####`, `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, links, bullet and numbered lists (nested), `>` quotes, fenced code, `---` dividers.
- To-dos `- [ ]`, tables, callouts (`<aside data-icon data-color>` or `> [!NOTE]`), toggles (`<details><summary>`), mentions and page links, file cards, bookmarks.
- Images, video and audio embed only for uploads in this workspace.

I ran the real parser (`fromMarkdown` + `stripDocumentHeader`) against the template below to confirm node output. Findings:

- Headings (level 2), bullet lists with nested bullets, and `**bold**` produce `heading`, `bulletList > listItem > paragraph` and `bold` marks as expected, with no warnings.
- **Consecutive lines without a blank line are merged into one paragraph** (soft break becomes a space). To keep `Between` / `Date` / `Duration` on separate lines, end each line with two trailing spaces (becomes a `hardBreak`), use a bullet list, or separate lines with blank lines.
- A transcript line such as `**[00:00:03] You:** text` parses cleanly as a paragraph with a bold run; the square-bracket timestamp is **not** treated as a link or reference, because it has no `(url)` after it.
- Empty paragraphs are dropped (`markdown.ts:39-41`), so extra blank lines are harmless, and blank-line spacing between transcript turns is not preserved as spacer lines.

## 3. Proposed document template

Title (the Docs node title, not in the body): `<Between names> – <YYYY-MM-DD HH:mm>`, for example `Jane Doe, Vlad Bibire – 2026-12-15 14:30`. Placed in the chosen folder, default root folder `Meetings`. Suggested icon: `🎙️` (the `icon` argument must be a single emoji with no ASCII letters or digits, max 16 chars, `untk-docs:convex/agent/write.ts:38-44`).

```markdown
**Between:** Vlad Bibire, Jane Doe  
**Date:** Tuesday 15 December 2026, 14:30  
**Duration:** 42 min

## Summary

- Decision or key point, one line, past tense
- **Action:** Jane sends the revised pricing by Friday
- Open question: who owns the migration plan?

## Transcript

**[00:00:03] You:** Hi Jane, thanks for joining.

**[00:00:07] Them:** Hi, happy to be here.

**[00:01:12] You:** Let's start with the timeline.
```

Notes:

- The first three lines end with two spaces so they stay on separate lines inside one paragraph. The Date and Duration formats are plain text produced by the app (locale-independent: weekday, day, month name, year, 24 h time; duration as `42 min`, or `1 h 05 min` over an hour).
- Summary is a flat bullet list produced by Claude Haiku, 3 to 10 bullets, with `**Action:**` prefixes for action items; no headings inside it, so the structure stays stable. No `# Title` line (title lives on the node).
- Transcript turns are one paragraph each. Merge consecutive lines from the same source within a few seconds into one turn to keep the document compact. Timestamp is elapsed time from Record (`HH:MM:SS`, or `MM:SS` under an hour), inside the bold run so it reads as a label. `You` = microphone, `Them` = system audio.
- Escape user and transcript text before interpolating it: leading `#`, `-`, `>`, `|`, `1.`, backticks, `*`, `_`, `<aside`/`<details`/`<page-link` tags and `[@...](...)` patterns would otherwise become structure or mentions. Backslash-escape markdown characters and neutralise `<`.
- Optional later: render "Between" names as person mentions, `[@Name](mention://person/MEMBER_ID)`, resolving ids with `list_members`. Plain text is the v1 default because "Between" is free text and may include people outside the workspace.
- Reading it back with `read_document` returns front matter then `# Title` then this body, so the layout round-trips.

## Blockers and risks

No Docs change is required. Things the implementation must handle:

1. **Redirect URI must be loopback `http`.** Custom schemes are rejected by `/register` (verified live). Register `http://127.0.0.1/callback` and pass an ephemeral port at authorize time.
2. **The shell's navigation guard would eject the redirect** to the system browser (`src/main/shell.ts:116-130`). Use a dedicated auth window with its own navigation handling, as described above.
3. **Refresh-token rotation.** Persist the new refresh token before using the access token, serialize refreshes (one in flight), and store tokens in the macOS Keychain via Electron `safeStorage`. A replayed refresh token after the 2 minute grace revokes the entire grant and forces the user through consent again (`oauthStore.ts:192-196`).
4. **Consent cannot be silent.** There is always an "Allow access" click and a loopback warning banner. Acceptable for a one-time connect; the first-run popup should say so before opening the window.
5. **No path lookup and non-idempotent creates.** Resolve folders client-side via `list_tree`, and re-check the tree before retrying a create after an error.
6. **Dev environment.** The dev Convex deployment's consent page is whatever `SITE_URL` is set to on that deployment (default `http://localhost:5176`); confirm it before testing OAuth against dev.
7. **Rate limits:** 30 writes/min and 10 registrations burst per IP; irrelevant for normal use, relevant for a retry loop.
