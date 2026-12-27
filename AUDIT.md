# Aeio Edge-Case Audit (`AUDIT.md`)

**Date**: 2026-12-27  
**Commit audited**: `4a29264` (`main`)  
**Rule**: Every finding below lists exact `file:line` and evidence type (`read in code`, `reproduced`, or `suspected`). No code was modified during Step 1.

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
