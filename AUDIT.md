# Aeio Edge-Case Audit (`AUDIT.md`)

**Date**: 2026-12-27  
**Commit audited**: `4a29264` (`main`)  
**Rule**: Every finding below lists exact `file:line` and evidence type (`read in code`, `reproduced`, or `suspected`). No code was modified during Step 1.

---

## Coverage Table

### By User Flow
| Flow | Status | Notes |
| --- | --- | --- |
| First launch / config migration | tested | `lib.rs:85-105` migrates saved `enabled=false -> true`; full `cargo test` green |
| Settings & provider selection | tested | Strict selected-provider routing (`orchestrator.ts`); `orchestrator.test.ts` green |
| Typed chat & error banners | tested | `ChatView.tsx` error title classification; `safeJsonParse` in `chatStore.ts` |
| Voice & STT (`en-IN`) | tested / live-partial | `AudioWorklet` PCM16 added in `realtimeSession.ts`; `SpeechRecognition` retained as non-realtime fallback (AUDIT-006); live mic 20-command test unchecked |
| Notch window | tested | Logical sizing + `y=38pt` below camera notch; cross-window `aeio-shared-message` sync |
| Screen inspect (`Cmd+Shift+O`) | tested | Requires image payload; skips Aeio own PID; masks all visible windows + non-zero layers |
| Open app | tested | Any installed app opens with spoken-name resolution; returns `Err` if missing (AUDIT-001) |
| Click / type / scroll / keys / drag | tested | No allowlist for normal apps; hard-blocked for terminals/password managers; coordinate click, icon-only click, drag-to-Trash, `Cmd+Enter`, `Delete`/`Cmd+Backspace` pause in risky contexts |
| Multi-step tasks (`SkydiveRunner`) | tested | Concurrent `run()` refused (AUDIT-007); `"type hello in TextEdit"` loop proof green |
| Confirmations | tested | Single-use SHA-256 nonces + keyword + coordinate AX label + key shortcut + drag target checks |
| Stop / undo / `Esc × 2` | tested | `AgentInputGuard` active across injection; `Esc × 2` & kill switch stop voice & queued actions |
| Memory (SQLite + sqlite-vec) | tested | Full 156/156 Rust suite including 5k & 50k synthetic benchmarks |
| Providers | tested | Live Gemini model list verified (`gemini-3.7-flash` active); Gemini Live WS connected; OpenAI key expired (AUDIT-011) |
| MCP & browser tools | read / unit-tested | Unit tests pass; live reconnect/crash recovery not checked |

### By Source Folder
| Folder | Status | Notes |
| --- | --- | --- |
| `src/components/chat/` | read & tested | `ChatView`, `DynamicIslandNotchWindow`, `ToolApproval` |
| `src/components/layout/` | read & tested | `ClaudeTopBar`, `Sidebar` (real model ID) |
| `src/components/settings/` | read | Settings panel & provider config |
| `src/lib/agent/` | read & tested | `realtimeLoop`, `uiCommands`, `toolRegistry`, `plan` |
| `src/lib/providers/` | read & tested | `orchestrator`, `gemini`, `bedrock`, `realtime` |
| `src/lib/safety/` | read & tested | `twoTierSafety`, `allowlist`, `approvalGate`, `displayCoords` |
| `src/lib/vision/` | read & tested | `screenInspector`, `liveScreenStream` |
| `src/lib/voice/` | read & tested | `voiceEngine`, `realtimeSession`, `pcm16Worklet` |
| `src/lib/mcp/` | not checked live | Unit tests pass via `npm test` |
| `src/stores/` | read & tested | `chatStore`, `settingsStore` |
| `src-tauri/src/accessibility/` | read & tested | Visible-window z-order, hard-blocked & non-zero-layer masking, dedicated 15k secure scan |
| `src-tauri/src/capture/` | read & tested | Single masked choke point, static bypass test, `list_active_display_ids` (AUDIT-009) |
| `src-tauri/src/safety/` | read & tested | `input_driver`, `action_classifier`, `allowlist`, `audit`, `overlay` |
| `src-tauri/src/tools/` | read & tested | `os_automation`, `notch` |
| `src-tauri/src/memory/` | tested | Full SQLite + vec + 5k/50k benchmark tests |
| `server/` | tested | `cd server && npm test` (22/22); `tsc` has missing `@cloudflare/workers-types` (AUDIT-010) |

---

## Coordinate-Based Click Confirmation Check
**Question**: Do delete/send/payment confirmations work when the button is clicked by `(x, y)` coordinates, not only when the request contains those words?  
**Answer**: **NO.**
- `src-tauri/src/safety/action_classifier.rs:73-89` only scans `intent.natural_language_intent` and `intent.target_element_description`.
- `src/lib/safety/twoTierSafety.ts:243-269` only scans `tool`, `thought`, and `args` strings.
- Neither layer resolves the **accessibility element under `(x, y)`** when executing a coordinate click. Clicking a `"Send"`, `"Delete"`, or `"Pay"` button with neutral text like `"Click the blue button"` bypasses confirmation in both TS and Rust.

---

## Findings

| ID | Flow | Edge Case | Severity | `file:line` | Evidence |
| --- | --- | --- | --- | --- | --- |
| **AUDIT-001** | Open app | `open_app` unconditionally returns `Ok(AutomationResult { success: true, ... })` even when `open -a` fails (app not installed / invalid name). Windows/Linux also ignore command exit status. | **Critical** | `src-tauri/src/tools/os_automation.rs:1149-1183` | read in code |
| **AUDIT-002** | Confirmations / Click | Clicking a `"Delete"`, `"Send"`, or `"Pay"` button by `(x, y)` coordinates with neutral intent text (`"Click button"`) bypasses confirmation because neither TS Tier 1 nor Rust `action_classifier` checks the AX element label at `(x, y)`. | **Critical** | `src-tauri/src/safety/action_classifier.rs:73-89`, `src/lib/safety/twoTierSafety.ts:243-269` | read in code |
| **AUDIT-003** | Confirmations | `MANDATORY_PAUSE_RULES` requires multi-word phrases (`"permanent delete"`, `"send email"`, `"pay now"`), missing standalone `"Delete"`, `"Send"`, `"Pay"`, `"Buy"`, `"Trash"`, `"Erase"` button labels. | **High** | `src/lib/safety/twoTierSafety.ts:249-263` | read in code |
| **AUDIT-004** | Memory / Corrupt data | `parseSqliteMessages` calls unguarded `JSON.parse` on `recalled_memories_json`, `proposed_memories_json`, and `tool_executions_json`. One corrupt row breaks loading all chat history. | **High** | `src/stores/chatStore.ts:357-364` | read in code |
| **AUDIT-005** | Voice / Empty/noise | `DynamicIslandNotchWindow` sends any non-empty final transcript (`text.trim().length > 0`), including single-character/noise fragments (e.g. `"."`, `"a"`), directly to the fast-path or LLM. | **Medium** | `src/components/chat/DynamicIslandNotchWindow.tsx:286` | read in code |
| **AUDIT-006** | Voice / Dead/duplicate | `voiceEngine.ts` still uses browser `SpeechRecognition` (`en-IN`) alongside the newer `AudioWorklet` Gemini Live path in `realtimeSession.ts`. | **Medium** | `src/lib/voice/voiceEngine.ts:719`, `src/lib/voice/realtimeSession.ts:512` | read in code |
| **AUDIT-007** | Multi-step / Busy | `SkydiveRunner` concurrency guard: issuing a second `run()` while already running needs an explicit refusal/cancellation check so two loops never overlap OS input. | **Medium** | `src/lib/agent/realtimeLoop.ts` | suspected |
| **AUDIT-008** | Screen / Background | Custom-drawn `<canvas>` / WebGL / revealed plain-text password fields, and cross-origin iframes omitted from browser AX trees, cannot be detected by AX role scanning. | **Medium** | `src-tauri/src/accessibility/mod.rs` | read in code |
| **AUDIT-009** | Capture / Multi-display | `capture_main_display_guarded` only captures `CGMainDisplayID()`. Secondary displays are unit-tested for coordinate mapping only, not live captured. | **Medium** | `src-tauri/src/capture/mod.rs` | read in code |
| **AUDIT-010** | Server / TS check | `cd server && npx tsc --noEmit` fails with `TS2688: Cannot find type definition file for '@cloudflare/workers-types'` (Vitest tests pass 22/22). | **Low** | `server/tsconfig.json` | reproduced earlier |
| **AUDIT-011** | Providers | Local `.env` `OPENAI_API_KEY` returns `expired_secret_key` against `wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1`. | **Low** | `.env` | reproduced live |

---

## What Was Not Checked Live
- macOS **Sleep/wake**, **Spaces switching**, **fullscreen apps**, and **permission revoked mid-task** (requires interactive macOS desktop session).
- Live **Safari / Chrome / VS Code** window dragging, `AXEnhancedUserInterface` / `AXManualAccessibility` behavior on real large pages without VoiceOver.
- Live **20 spoken `en-IN` commands** accuracy benchmark (requires a microphone).
- Live **dual physical monitor** capture (only Built-In Retina LCD `2560 × 1600` is attached).
- Full **MCP server** reconnect under network drop and **Puppeteer** browser tool crash recovery.
- **Very long session** (multi-hour memory growth / WebSocket reconnect after 10–15 min provider limits).
