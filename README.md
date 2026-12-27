# Aeio (v0.1.0)

Local-first macOS desktop AI assistant built with **Tauri v2**, **Rust**, and **React 19**.

## Build Artifact
- **macOS App**: `src-tauri/target/release/bundle/macos/aeio.app`
- **macOS DMG (`x64`)**: `src-tauri/target/release/bundle/dmg/aeio_0.1.0_x64.dmg` (unsigned local build)

## What Works
- **Strict provider routing**: Uses only the provider selected in Settings (no silent fallback to AWS Bedrock or other cloud providers). Live-verified Gemini model ID: `gemini-3.7-flash`.
- **Default-on computer control**: Enabled out of the box (migrates legacy saved `enabled=false` configs to `true`). Any installed app can be opened with spoken-name resolution (`"settings"` → `System Settings`, `"chrome"` → `Google Chrome`). Missing apps return an honest error.
- **Safety gates**:
  - Password managers, Keychain, terminals, and System Settings are **hard-blocked** for reading/typing/input.
  - Confirmations (single-use SHA-256 nonces) are required for delete, send, payment, credential, and security actions — including coordinate clicks over sensitive AX buttons, unlabeled clicks in risky apps, drag-to-Trash, `Enter`/`Cmd+Enter`, `Delete`/`Cmd+Backspace`, and newlines in messaging/checkout contexts.
  - Normal labeled browsing and Finder navigation do not pause needlessly.
  - Global `Esc × 2` kill switch and `AgentInputGuard` human-takeover protection.
- **Guarded screen capture**: Every capture path (live stream, `Cmd+Shift+O`, `capture_screen`, visual audit trail) passes through one choke point (`capture_masked_png_bytes()`). Masks `AXSecureTextField` rects across all visible windows (front and background), blacks out hard-blocked apps and non-safe floating layers (e.g. Notification Center OTP banners), re-checks window bounds post-capture, and skips Aeio's own PID.
- **Target-scoped verification**: `SkydiveRunner` checks AX element state changes or cropped region diffs near the target instead of global screen hashes.
- **Local memory**: SQLite + `sqlite-vec` hybrid retrieval (full 157/157 Rust test suite including 5k and 50k synthetic benchmarks).
- **AudioWorklet PCM16 capture**: Same-origin `/pcm16-processor.js` (`16 kHz` mono, `en-IN`) loads cleanly under production CSP (`script-src 'self'; worker-src 'self'`). All live mic buttons (`ChatInput`, `VoiceHUD` orb & Live Duplex toggle, and `DynamicIslandNotchWindow` mic) route directly to `globalRealtimeDuplexSession` and show clear errors when an API key or mic permission is missing. Browser `SpeechRecognition` and the non-functional Wake-Word UI buttons have been removed.
- **UI**: Fixed macOS overlay traffic-light clearance above the sidebar header; logical notch sizing below the camera notch; cross-window message/error sync; real error banner titles.

## Setup (macOS)
1. Open `aeio_0.1.0_x64.dmg` and drag `aeio.app` into **Applications** (or run `npm run tauri dev`).
2. Grant macOS permissions in **System Settings → Privacy & Security** (to `aeio.app`, or to **Terminal** when running in dev mode):
   - **Screen Recording**
   - **Accessibility**
   - **Microphone**
3. Open **Settings** in Aeio, select your provider (e.g. **Gemini**), and save your API key (stored in macOS Keychain).

## Automated Test Status
- `cargo test --manifest-path src-tauri/Cargo.toml` (unfiltered): **157 passed, 0 failed**
- `npx tsc --noEmit`: **0 errors**
- `npm test`: **66/66 files, 1,220/1,220 passed**
- `cd server && npm test`: **2/2 files, 22/22 passed**
- `npm run build` & `npm run tauri build`: **passed**

## Not Yet Verified on Real Hardware
- Full interactive 10-minute check in [RELEASE_CHECK.md](RELEASE_CHECK.md) using the installed `aeio.app`: opening apps, `Cmd+Shift+O` reading `banana 42`, typing `hello` in TextEdit, fake password masking in Safari/Chrome (front and behind TextEdit), confirmation modals, and `Esc × 2`.
- Live microphone testing and 20 spoken `en-IN` commands using the `AudioWorklet` Gemini Live path.
- Dual physical monitors, sleep/wake, Spaces switching, and fullscreen apps.

## Known Limits
- Custom-drawn `<canvas>` / WebGL / revealed plain-text password fields and omitted cross-origin iframes cannot be detected by AX role scanning.
- DMG bundle is `x64` (unsigned).
- Local `.env` `OPENAI_API_KEY` must be rotated if using OpenAI Realtime.
