# Aeio

Aeio is a local-first personal AI assistant that lives on your desktop instead of inside a browser tab. It combines persistent, transparently editable long-term memory with real OS-level tool execution—allowing you to search local files, read or write clipboards, execute shell scripts with explicit approval gates, and maintain contextual knowledge across months of work. Powered natively by local open-weight models (such as Qwen3-Coder or DeepSeek running locally via Ollama) with zero data leakage, Aeio also provides optional Bring-Your-Own-Key (BYOK) cloud provider support (Anthropic Claude, OpenAI) stored securely in your OS keychain.

---

## Key Features

- **Global Hotkey Access**: Summon Aeio from any application (`Cmd/Ctrl+Shift+Space` main window, `Cmd/Ctrl+Shift+V` Dynamic Island voice notch, `Cmd/Ctrl+Shift+O` screen inspect, `Cmd/Ctrl+D` instant voice↔text switch, `Esc×2` emergency stop).
- **Skydive-Class Real-Time Desktop Control**:
  - **Fast Native Capture**: Zero-subprocess macOS CoreGraphics + ImageIO ephemeral frame streaming (with drop-stale ring buffer, frame-diff dedup, and `screencapture` fallback).
  - **Cross-Platform Accessibility Grounding**: Native macOS `AXUIElement` (`AXPress`), Windows UI Automation (`UIAutomationClient`), and Linux AT-SPI2 tree inspection for pixel-accurate, focus-safe targeting.
  - **`Do` vs. `Guide` Mode**: Either act autonomously with a virtual cursor & click ripples, or draw click-through circles, arrows, highlights, and numbered guide steps without clicking.
  - **HUD Self-Exclusion**: Overlay and notch windows exclude themselves from screenshots (`NSWindowSharingNone` / `WDA_EXCLUDEFROMCAPTURE`).
- **Full-Duplex Live Voice & Barge-In**: Plugs OpenAI Realtime API and Gemini Live API directly into live PCM16 microphone streaming inside `VoiceHUD` (**Live Duplex** toggle), with instant playback flush and mid-task steering on barge-in. Also supports local Wake Word, Voicebox, Kokoro, ElevenLabs, and native TTS.
- **Enterprise-Grade Safety & Cost Control**: Two-tier real-time safety stack (`evaluateTier1` `0.0055 ms` p50 + Tier 2 reviewer), indirect prompt-injection scanner & untrusted-content delimiters, physical mouse/key override & secure-input auto-pause, bounded hold (`250ms` default / `1000ms` max), SQLite-persisted allowlist, single-use SHA-256 approval nonces, sensitive data masking (Luhn cards, API keys, SSNs, passwords), sensitive-path & destructive-shell guards, and **`CostGuard` (`$0.00` = strict local-only lock)**.
- **Power Tools**: Learned reusable skills & zero-token voice phrase shortcuts, built-in offline **Dry-Run Demo**, action-level **Undo Stack** (`"undo that"`), passive **Screen Watch Mode**, sandboxed Puppeteer browser operator, deep web reader, and MCP client.
- **Transparent, Editable Memory**: Auto-proposes and persists facts, preferences, projects, and contacts with BM25 keyword search, FTS5 full-text indexing, and `sqlite-vec` cosine similarity vector retrieval.
- **Local-First & Multi-Provider**: Runs offline via Ollama/Qwen, or with BYOK cloud providers (AWS Bedrock, Anthropic Claude, OpenAI, Google Gemini).
- **Workspace Scoping**: Organize memories, conversations, and context into isolated project workspaces with zero cross-project leakage.

---

## Building from Source

### Prerequisites

1. **Node.js**: v20 or higher ([Download](https://nodejs.org/))
2. **Rust**: Latest stable toolchain via rustup ([Install Rust](https://rustup.rs/))
3. **Local AI Engine**: [Ollama](https://ollama.com/) with Qwen3-Coder model pulled:
   ```bash
   ollama pull qwen2.5-coder:7b
   ```
4. **Platform Dependencies**:
   - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
   - **Linux**: `libwebkit2gtk-4.1-dev`, `build-essential`, `curl`, `wget`, `file`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`
   - **Windows**: Microsoft Visual Studio C++ Build Tools and WebView2 Runtime

### Setup & Development

1. Clone the repository:
   ```bash
   git clone https://github.com/jaggureddy11/aeio.git
   cd aeio
   ```

2. Install frontend dependencies:
   ```bash
   npm install
   ```

3. Fetch and verify semantic embedding model weights:
   - **macOS / Linux**:
     ```bash
     bash scripts/fetch-models.sh
     ```
   - **Windows (PowerShell)**:
     ```powershell
     .\scripts\fetch-models.ps1
     ```

4. Run in local development mode:
   ```bash
   npm run tauri dev
   ```

5. Build production bundle:
   ```bash
   npm run tauri build
   ```

---

## Verification & Testing

Aeio maintains automated test suites across both frontend and backend layers:

- **Frontend Tests (Vitest — 59 files, 1,182 tests)**:
  ```bash
  npm test
  ```
- **Cloud Proxy Tests (Vitest — 22 tests)**:
  ```bash
  cd server && npm test
  ```
- **Backend Tests (Cargo)**:
  ```bash
  cargo test --manifest-path src-tauri/Cargo.toml --lib
  ```
- **Reproducible Benchmarks** (see [BENCHMARKS.md](BENCHMARKS.md) — `11.62 MB` release binary, `0.0055 ms` p50 Tier-1 safety filter):
  ```bash
  node --experimental-strip-types scripts/benchmark.mjs
  ```
- **Architecture Decision Log**: See [decisions.md](decisions.md) (ADR-001 through ADR-019).
- **5,000-Memory Scale Benchmark**:
  ```bash
  cargo test --manifest-path src-tauri/Cargo.toml -- --nocapture test_synthetic_5000_memories_search_benchmark
  ```

---

## Your Data & Privacy

Aeio is built from the ground up as a local-first system. You have absolute ownership and control over your memories, conversations, and keys:

### 1. Where Data Lives on Disk
All persistent memories, conversation records, and workspace configurations are stored in an encrypted/local SQLite database:
- **macOS**: `~/Library/Application Support/com.aeio.desktop/aeio_memories.db`
- **Windows**: `%APPDATA%\com.aeio.desktop\aeio_memories.db`
- **Linux**: `~/.local/share/com.aeio.desktop/aeio_memories.db`

API keys are **never** written to this database or any plaintext file on disk—they are stored exclusively in your operating system's native secure credential manager (macOS Keychain, Windows Credential Manager, or Linux Secret Service via FreeDesktop DBus).

### 2. Exporting Your Data
You can export your entire memory store at any time with one click from the **Memory Panel**:
- **JSON**: Machine-readable format containing full timestamps, IDs, categories, and contents (`exports/aeio-memories.json`).
- **Markdown**: Formatted, human-readable document organized into distinct category sections (`exports/aeio-memories.md`).

### 3. Complete Data Removal & Uninstallation
To completely remove Aeio and purge all traces of your data:
1. Delete the application bundle from `/Applications` (macOS) or Windows Add/Remove Programs.
2. Delete the application data directory:
   - **macOS**: `rm -rf "$HOME/Library/Application Support/com.aeio.desktop"`
   - **Windows**: Remove `%APPDATA%\com.aeio.desktop`
   - **Linux**: `rm -rf "$HOME/.local/share/com.aeio.desktop"`
3. Remove stored API keys from OS keychain (e.g. search for `aeio` in macOS Keychain Access or Windows Credential Manager).

### 4. Memory Context & Cloud Providers
Aeio is completely private by default when querying local models (Ollama)—prompts, recalled long-term memories, and system interactions remain strictly on your local machine with zero network egress.

When using external cloud providers (Anthropic Claude or OpenAI), recalled memories relevant to your prompt are transmitted in the context window to enable informed responses. Aeio provides two explicit layers of protection for this:
- **Pre-Send Consent Warning**: Whenever a message will transmit recalled memories to a cloud provider, an explicit amber consent banner is displayed directly above the input box before you send.
- **Privacy Opt-Out Toggle**: Under **Settings -> Privacy**, you can enable **"Never send memory context to cloud providers"**. When enabled, Aeio automatically strips all recalled memories from the outbound request payload at the network level and displays an in-chat notice that context was withheld for privacy.

---

## License

Proprietary. All Rights Reserved.  
Copyright © 2026 Aeio.
