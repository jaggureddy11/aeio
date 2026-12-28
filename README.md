# Aeio (`v0.1.0`)

A local-first macOS desktop AI assistant (Tauri v2, Rust, React 19). Speak or type, and Aeio sees your screen, acts across apps, and keeps sensitive data protected.

[![Watch the Aeio launch video](./docs/aeio-launch-poster.jpg)](./aeio-launch-video.mp4)

**[Watch the launch video (48s · 1080p MP4)](./aeio-launch-video.mp4)**

## Highlights
- **Voice & text**: Live `en-IN` voice (`AudioWorklet`) and chat synced across the main window and notch.
- **Screen & actions**: Reads the active display (`Cmd+Shift+O`), opens any app, clicks, types, fills forms, and rewrites selected text in place.
- **Private & safe**: Masks passwords and floating OTP banners, hard-blocks password managers/Keychain/Terminal, asks before send/delete/pay, and stops instantly on **`Esc × 2`**.
- **Flexible AI**: Offline Ollama or BYOK (`Gemini`, `Claude`, `OpenAI`) with strict routing, plus local `SQLite` memory and MCP tools.

## Setup (macOS)
1. Install `aeio_0.1.0_x64.dmg` (unsigned `x64`) into **Applications**, or run `npm run tauri dev`.
2. Grant **Screen Recording**, **Accessibility**, and **Microphone** in System Settings.
3. Pick a provider in **Settings** and save your API key (stored in macOS Keychain).

## Status
- Automated tests pass: Rust (`157/157`), frontend (`1,226`), server (`22/22`), `tsc` (`0` errors).
- Early `v0.1.0` build — live hardware checks in [RELEASE_CHECK.md](RELEASE_CHECK.md) are still pending.
- Known limit: custom-drawn `<canvas>` / WebGL / revealed password fields can't be detected by AX role scanning yet.

## Docs
[capabilities.md](capabilities.md) · [RELEASE_CHECK.md](RELEASE_CHECK.md) · [AUDIT.md](AUDIT.md) · [decisions.md](decisions.md)
