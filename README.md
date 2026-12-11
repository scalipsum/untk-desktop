# UNTK Labs (desktop)

Desktop app (macOS, Windows, Linux) for the UNTK Labs apps. It loads the live web apps, so every app deploy reaches the desktop app instantly — no app code lives here.

Download: https://github.com/scalipsum/untk-desktop/releases/latest

```sh
bun install
bun run dev
```

## macOS signing

1. Upload `~/.untk-signing/DeveloperID.certSigningRequest` at developer.apple.com → Certificates → **Developer ID Application**, download the `.cer`.
2. Create an app-specific password at account.apple.com → Sign-In and Security.
3. Run `scripts/setup-mac-signing.sh ~/Downloads/developerID_application.cer`. It builds the `.p12`, writes `.env` (gitignored) and sets the GitHub secrets used by the release workflow.
