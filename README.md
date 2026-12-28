<div align="center">

<img src="./docs/logo-mark.png" alt="Aeio logo" width="92" />

<h1>aeio</h1>

<p>Local-first desktop AI for macOS. Speak or type — it sees your screen, acts across apps, and protects sensitive data.</p>

<p>
  <img src="https://img.shields.io/badge/version-v0.1.0-0FA958?style=flat-square" alt="v0.1.0" />
  <img src="https://img.shields.io/badge/macOS-x64_unsigned-141615?style=flat-square" alt="macOS x64 unsigned" />
  <img src="https://img.shields.io/badge/stack-Tauri_v2_%C2%B7_Rust_%C2%B7_React_19-141615?style=flat-square" alt="Stack" />
</p>

<br />

<a href="./aeio-launch-video.mp4">
  <img src="./docs/aeio-launch-poster.jpg" alt="Watch the Aeio launch video (0:48)" width="100%" />
</a>

</div>

---

| | |
|---|---|
| **Voice & text** | Live `en-IN` voice (`AudioWorklet`) and chat synced across window and notch |
| **Screen & actions** | Reads active display (`Cmd+Shift+O`), opens apps, clicks, types, fills forms, rewrites text |
| **Private & safe** | Masks passwords & OTP banners, hard-blocks Keychain/1Password/Terminal, pauses before send/delete/pay, **`Esc × 2`** stop |
| **Your choice of AI** | Offline Ollama or BYOK (`Gemini`, `Claude`, `OpenAI`) with strict routing, `SQLite` memory & MCP tools |

## Setup

1. Install `aeio_0.1.0_x64.dmg` (unsigned `x64`) into **Applications**, or run `npm run tauri dev`.
2. Grant **Screen Recording**, **Accessibility**, and **Microphone** in System Settings.
3. Choose a provider in **Settings** and save your API key (stored in macOS Keychain).

## Status

- Automated tests pass: Rust `157/157` · Frontend `1,226` · Server `22/22` · `tsc` `0` errors.
- Early `v0.1.0` — live hardware checks in [RELEASE_CHECK.md](RELEASE_CHECK.md) are still pending.
- Known limit: custom-drawn `<canvas>` / WebGL / revealed password fields aren't detected by AX role scanning yet.

<div align="center">
  <br />
  <a href="capabilities.md">Capabilities</a> ·
  <a href="RELEASE_CHECK.md">Release Check</a> ·
  <a href="AUDIT.md">Audit</a> ·
  <a href="decisions.md">Decisions</a>
</div>
