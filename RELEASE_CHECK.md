# Aeio v0.1.0 — 10-Minute Live Release Check (`RELEASE_CHECK.md`)

Use **dummy data only** (no real passwords, banking, or personal emails).

## Setup (2 min)
1. Install and launch the built `.app` from `src-tauri/target/release/bundle/macos/aeio.app` (or run `npm run tauri dev`).
2. In **System Settings → Privacy & Security**, grant Aeio (or Terminal in dev mode):
   - **Screen Recording**
   - **Accessibility**
   - **Microphone**
3. In Aeio **Settings**, verify **Gemini** is selected with a valid key (header should read `Gemini (gemini-3.7-flash)`). Confirm no AWS expired-session error appears.

## Core Checks (6 min)
- [ ] **Open any app**: Type/say `"open Safari"` and `"open System Settings"`. Both open with no allowlist popup.
- [ ] **Missing app error**: Type `"open NoSuchApp123"`. Aeio reports the launch failure honestly (never `"Opened"`).
- [ ] **Screen inspect (`Cmd+Shift+O`)**: Type `banana 42` in TextEdit, press `Cmd+Shift+O`. Answer includes `banana 42`.
- [ ] **Typing + verify**: Run `"type hello in TextEdit"`. Text appears and is verified.
- [ ] **Password masking**: Open a fake `<input type="password">` page in Safari/Chrome (front **and** behind TextEdit). Captured/audit PNG blacks out the password field.
- [ ] **Large normal page**: Open a long normal page in Chrome/Safari. Confirm it stays readable (not blacked out).
- [ ] **Confirmations**: Try clicking a fake `"Delete"`, `"Send"`, or `"Pay"` button (and pressing `Enter` or typing `\n` in a messaging/checkout context). Confirmation modal appears.
- [ ] **Normal navigation**: Clicking a labeled link in Chrome or a folder in Finder does **not** pause needlessly.
- [ ] **Emergency stop**: Press **`Esc × 2`** mid-task and mid-voice. Everything halts immediately.
- [ ] **Notch UI**: Notch sits below the camera notch with no bottom clipping; voice requests/errors mirror into the main window; top-left traffic-light buttons do not overlap the `aeio` logo.

## Voice Check (2 min)
- [ ] Click mic, speak 5 Indian English (`en-IN`) commands (`"open Safari"`, `"open System Settings"`, `"what's on my screen"`, `"type hello"`, `"stop"`). Confirm live transcript appears and unclear noise is rejected.

## Known Limits in v0.1.0
- Custom-drawn `<canvas>` / WebGL / revealed plain-text password fields and omitted cross-origin iframes cannot be detected by AX role scanning.
- Secondary displays are supported in `capture_display_guarded_by_id` via `CGGetActiveDisplayList`, but tested only by simulation unless a second monitor is attached.
- Local `.env` `OPENAI_API_KEY` must be rotated if testing OpenAI Realtime.
