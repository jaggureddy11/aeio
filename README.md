<div align="center">

<img src="./docs/logo-mark.png" alt="Aeio logo" width="92" />

<h1>aeio</h1>

<p>Local-first desktop AI for macOS. Speak or type — it sees your screen, acts across apps, and protects sensitive data.</p>

<p>
  <a href="https://github.com/jaggureddy11/aeio/releases/download/v0.1.0/aeio_0.1.0_x64.dmg">
    <img src="https://img.shields.io/badge/Download_for_macOS-.dmg_(v0.1.0)-0FA958?style=for-the-badge&logo=apple&logoColor=white" alt="Download Aeio for macOS" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/version-v0.1.0-141615?style=flat-square" alt="v0.1.0" />
  <img src="https://img.shields.io/badge/macOS-x64_unsigned-141615?style=flat-square" alt="macOS x64 unsigned" />
  <img src="https://img.shields.io/badge/stack-Tauri_v2_%C2%B7_Rust_%C2%B7_React_19-141615?style=flat-square" alt="Stack" />
</p>

<p>
  <a href="https://aeio-ai.cloud.run">Website</a> ·
  <a href="https://github.com/jaggureddy11/aeio/releases/tag/v0.1.0">Release notes</a> ·
  <a href="https://github.com/jaggureddy11/aeio/releases/download/v0.1.0/SHA256SUMS.txt">SHA-256</a>
</p>

<br />

https://github.com/user-attachments/assets/898805d5-5621-4e97-bfb8-75ce60758bd1

</div>

---

<table>
  <tbody>
    <tr>
      <td><strong>Voice &amp; text</strong></td>
      <td>Live <code>en-IN</code> voice (<code>AudioWorklet</code>) and chat synced across window and notch</td>
    </tr>
    <tr>
      <td><strong>Screen &amp; actions</strong></td>
      <td>Reads active display (<code>Cmd+Shift+O</code>), opens apps, clicks, types, fills forms, rewrites text</td>
    </tr>
    <tr>
      <td><strong>Private &amp; safe</strong></td>
      <td>Masks passwords &amp; OTP banners, hard-blocks Keychain/1Password/Terminal, pauses before send/delete/pay, <strong><code>Esc × 2</code></strong> stop</td>
    </tr>
    <tr>
      <td><strong>Your choice of AI</strong></td>
      <td>Offline Ollama or BYOK (<code>Gemini</code>, <code>Claude</code>, <code>OpenAI</code>) with strict routing, <code>SQLite</code> memory &amp; MCP tools</td>
    </tr>
  </tbody>
</table>

## Install (macOS)

1. Download **[aeio_0.1.0_x64.dmg](https://github.com/jaggureddy11/aeio/releases/download/v0.1.0/aeio_0.1.0_x64.dmg)** (`87 MB`), open it, and drag **aeio.app** into **Applications**.
2. Open Aeio — because this `v0.1.0` preview is **unsigned**, use **Right-click → Open** (or **System Settings → Privacy & Security → Open Anyway**).
3. In **System Settings → Privacy & Security**, grant **Screen Recording**, **Accessibility**, and **Microphone**, then restart Aeio once.
4. Open **Settings** inside Aeio, pick **Gemini**, **Claude**, **OpenAI**, or local **Ollama**, and save your API key (stored in macOS Keychain).

### Quick Tips

- **Apple Silicon (M1–M4):** This preview is an `x64` (Intel) build and runs via **Rosetta 2**. If macOS prompts to install Rosetta, click **Install** (or run `softwareupdate --install-rosetta`).
- **If macOS says “app is damaged”:** Clear the quarantine flag with `xattr -cr /Applications/aeio.app`.
- **Shortcuts:** `Cmd+Shift+O` inspects your active screen · **`Esc × 2`** (or moving your mouse) stops voice and actions immediately.
- **Run from source:** `npm install && npm run tauri dev` (requires Rust, Node.js, and Xcode Command Line Tools).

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
