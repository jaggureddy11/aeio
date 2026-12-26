# Aeio Benchmarks

All numbers below were measured directly by running `node --experimental-strip-types scripts/benchmark.mjs` against the current repository build artifacts and TypeScript source modules (`src/lib/vision/liveScreenStream.ts`, `src/lib/safety/twoTierSafety.ts`, and `src/lib/safety/privacyRetention.ts`). No values are estimated or synthetic.

---

## Latest Measured Results

### Environment

- **Timestamp**: `2026-12-26T20:32:15.046Z`
- **OS**: Darwin 25.6.0 (`darwin/x64`)
- **CPU**: Intel(R) Core(TM) i7-1068NG7 CPU @ 2.30GHz (8 cores)
- **Memory**: 32.00 GB
- **Node.js**: `v25.5.0`

### Build Artifact Sizes

| Artifact | Size | Details |
| --- | ---: | --- |
| `dist/` total | 2.40 MB | 12 files (2,515,689 B) |
| `dist/` JS (raw) | 945.49 KB | 5 chunks (968,182 B) |
| Largest JS chunk | 570.49 KB | `index-DnsPSZd3.js` (584,181 B) |
| `dist/` CSS (raw) | 133.88 KB | 1 file(s) (137,089 B) |
| `src-tauri/target/debug/aeio` | 70.10 MB | 73,505,064 B |
| `src-tauri/target/release/aeio` | 11.62 MB | 12,189,208 B |

### Hot-Path Microbenchmarks

| Benchmark | Iterations | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Ops/sec |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `computeFrameSignature` (200 KB base64) | 200 | 0.01816 | 0.01736 | 0.01885 | 0.04749 | 53,545 |
| `evaluateTier1` (mixed safety checks) | 1000 | 0.00764 | 0.00550 | 0.01072 | 0.02801 | 126,190 |
| `maskSensitiveText` (redaction) | 500 | 0.00493 | 0.00459 | 0.00870 | 0.02064 | 189,211 |
| `scanPromptInjection` (injection rules) | 500 | 0.00256 | 0.00178 | 0.00468 | 0.01433 | 359,418 |

> Raw per-benchmark `minMs` / `maxMs` / `totalMs`:
> - `computeFrameSignature`: total `3.735 ms`, min `0.01654 ms`, max `0.06513 ms`
> - `evaluateTier1`: total `7.925 ms`, min `0.00314 ms`, max `0.93722 ms`
> - `maskSensitiveText`: total `2.643 ms`, min `0.00157 ms`, max `0.11174 ms`
> - `scanPromptInjection`: total `1.391 ms`, min `0.00143 ms`, max `0.05347 ms`

### Optional Live Capture Check

- **Status**: Skipped by default so headless/CI runs never block on macOS Screen Recording permissions. Run with `--capture` locally on a permitted macOS desktop to measure a single silent `screencapture -x` pass.

---

## How to Reproduce

Run the benchmark suite from the repository root (Node.js v22.6+ or v25+):

```bash
# Default Markdown table + JSON report (no GUI / Screen Recording prompt)
node --experimental-strip-types scripts/benchmark.mjs

# Machine-readable JSON only
node --experimental-strip-types scripts/benchmark.mjs --json

# Opt-in live macOS screencapture latency check (deletes temp PNG immediately)
node --experimental-strip-types scripts/benchmark.mjs --capture
```

If you want fresh artifact sizes first, build the frontend bundle and/or Tauri release binary:

```bash
npm run build
npm run tauri build
```

For the Rust SQLite/vector 5,000-memory search benchmark:

```bash
cargo test --manifest-path src-tauri/Cargo.toml -- --nocapture test_synthetic_5000_memories_search_benchmark
```

---

## Manual Field-Testing Checklist

Run these desktop checks on a real macOS machine before cutting a tagged release:

- [ ] **macOS Screen Recording & Accessibility permissions**: Reset or test on a clean profile; verify System Settings prompts clearly for both **Screen Recording** and **Accessibility**, and confirm Aeio detects missing permissions without crashing or hanging.
- [ ] **Live capture latency (ms)**: Run `node --experimental-strip-types scripts/benchmark.mjs --capture` and verify live stream capture timing in the app HUD; confirm temporary capture PNGs are never left behind on disk.
- [ ] **`AXPress` accuracy**: Target standard native macOS buttons (menu bar items, dialog buttons, toolbar actions) across at least 3 apps (e.g., Finder, Notes, Safari/Chrome) and verify Accessibility element resolution clicks the intended target without falling back to wrong coordinates.
- [ ] **`Esc×2` halt latency**: Trigger an active multi-step agent run and double-tap `Esc`; confirm immediate abort of pending actions, stream stop, and clear halted status in the UI/HUD (target perceptually instant stop).
- [ ] **Mouse takeover pause**: During an automated cursor action sequence, move the physical mouse manually; verify Aeio detects human pointer override, pauses automation immediately, and disarms `unattended` policy mode back to `standard`.
- [ ] **`$0 Local-Only` block**: Set session cost cap to `$0` with local-only enforcement enabled; attempt a request against a cloud provider (OpenAI/Anthropic) and confirm it is blocked before any network request leaves the machine while local Ollama continues working.
- [ ] **Live Duplex barge-in**: Start a spoken response in Live Duplex mode and interrupt mid-sentence with voice; verify TTS playback cuts off promptly, audio input switches cleanly back to listening, and no stale response audio replays.

---

## Recording a README Demo GIF

### Option A: Terminal / CLI workflow (`asciinema` + `agg` or `svg-term`)

```bash
brew install asciinema
asciinema rec aeio-demo.cast
# Run commands (e.g. benchmark, cargo test, npm test), then Ctrl+D
asciinema play aeio-demo.cast
```

### Option B: Desktop app workflow (macOS QuickTime + `ffmpeg` palette GIF)

1. Open **QuickTime Player** -> **File** -> **New Screen Recording**, select the Aeio window region, and record a short 10–20 second clip as `aeio-demo.mov`.
2. Convert to a crisp, lightweight GIF using a two-pass `ffmpeg` palette recipe:

```bash
# Pass 1: generate optimal 256-color palette
ffmpeg -y -i aeio-demo.mov \
  -vf "fps=12,scale=960:-1:flags=lanczos,palettegen=stats_mode=diff" \
  palette.png

# Pass 2: render GIF with dithering tuned for dark obsidian UI
ffmpeg -y -i aeio-demo.mov -i palette.png \
  -lavfi "fps=12,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle" \
  -loop 0 aeio-demo.gif

rm palette.png
```

Target under **5 MB** for fast GitHub README loading (reduce `fps` to `10` or width to `800` if larger).
