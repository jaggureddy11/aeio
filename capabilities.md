# Aeio — Capabilities

This document defines what Aeio can do, organized by maturity tier. Use it as the source of truth when prompting Antigravity's agent for new features — each capability below should map to one build task, and each has a rough acceptance test so you know when it's actually done, not just scaffolded.

---

## Tier 0 — Foundation (must work before anything else matters)

| Capability | Description | Acceptance test |
|---|---|---|
| Global summon | Hotkey shows/hides the app from anywhere in the OS | Works with 5 other apps focused, including full-screen apps |
| Local-first chat | Chat works fully offline via Ollama, zero API key required | Airplane mode, fresh install, first message succeeds |
| BYOK fallback | User can add a Claude/OpenAI key for higher-quality responses | Switching provider mid-conversation doesn't lose context |
| Persistent conversations | Chats survive app restarts | Kill the app mid-conversation, reopen, history intact |

---

## Tier 1 — Memory (the core differentiator)

| Capability | Description | Acceptance test |
|---|---|---|
| Structured memory store | Facts, preferences, projects, people stored as discrete editable records, not raw chat logs | User can open memory panel and read every stored fact in plain English |
| Transparent recall | When a response uses a memory, it's visibly cited/highlighted in the UI | User can hover/click a response and see which memories fed it |
| Manual edit/delete | User can correct or remove any memory directly | Editing a memory changes future responses immediately, no restart needed |
| Auto-capture | Assistant proposes new memories from conversation, user approves before they're saved | Nothing is written to the store without a visible approval step (or an explicit "always allow" toggle the user sets) |
| Scoped recall | Memory search is workspace-aware — a "work project" memory doesn't leak into a "personal" chat unless relevant | Two separate workspaces stay contextually isolated in a blind test |
| Vector + keyword hybrid search | Retrieval isn't purely semantic — exact terms (names, file paths, numbers) are never missed | Searching a memory by its exact wording always finds it, even if semantically generic |

---

## Tier 2 — Tool execution / OS integration

| Capability | Description | Acceptance test |
|---|---|---|
| File read & search | Read file contents, search by name/content in a chosen directory | Assistant can answer "what's in my Downloads folder" accurately |
| Clipboard context | Read/write clipboard on request | "Summarize what I just copied" works without pasting manually |
| Shell/script execution | Run commands or scripts, always behind an approval dialog | Destructive commands (rm, del, format) show an extra explicit warning, not just the standard approval |
| App launching | Open apps, URLs, files with the default handler | "Open my resume" launches the right app |
| Active window awareness | Optionally read the title/content of the frontmost window for context | Off by default; user must opt in per-session or permanently |
| Approval memory | User can mark a specific tool+context combo as "always allow" so it stops asking | Doesn't silently expand to unrelated commands — scoped narrowly |
| Voice OS Automation | Hands-free JARVIS voice control across macOS & Windows (Spotify playback, master volume, web search, lock screen) | Spoken "play Back in Black on Spotify" or "set volume to 50%" executes with audio confirmation (<1ms) |
| System-Wide Dictation | VoiceOS-style hands-free dictation that polishes spoken stream-of-consciousness speech and pastes directly into any active app | Voice input automatically injects into focused Slack, Notion, VS Code, or Browser input |
| In-Place Selection Rewriter | Highlights text in any application, speaks a transformation directive, and replaces selection in-place | Cmd+C capture -> LLM transformation -> Cmd+V in-place replacement across any focused window |
| Ambient Floating Notch | Minimizes VoiceHUD into a liquid glass top pill with live audio waveform and compact task status | Expands/collapses smoothly without losing background agent context |
| Model Context Protocol (MCP) Client | Connects local stdio MCP servers (Postgres, GitHub, Slack, SQLite, filesystem) dynamically with JSON-RPC 2.0 handshake and runtime tool execution | Connecting an MCP server immediately exposes its tools in the agent tool registry and ReAct runner |
| Deep Web Research Engine | Extracts clean, LLM-ready markdown from any webpage or article, stripping ads, styles, navigation, and SVG boilerplate | Browse any URL, parses readable text and structured links without external headless browsers |
| Ambient Autonomous Background Dock | Obsidian glass floating task monitor tracking active multi-step autonomous plans in real time with step counts, thoughts, tools, and cancel control | Executes multi-step agent plans in background while user works, notifying upon finish |
| Skydive Real-Time Desktop Control | **[PARTIAL — Batch B pending]** `Do` / `Guide` loop (`default` / `fastest`), mid-task steering, drop-stale ephemeral frame stream (in-process macOS CoreGraphics + `ImageIO`), and click-through SVG annotations + virtual cursor. *Not yet complete:* `SkydiveRunner` does not yet auto-start `globalLiveScreenStream` or attach `frame.base64` to its default planner, Retina pixel→logical scaling is unimplemented, stale-frame checks are missing, and post-action verification currently reports optimistic status rather than before/after comparison. | Guide overlays and unit/integration tests pass; live vision-driven `Do` loop awaits M0.5 Batch B. |
| Cross-Platform Accessibility Tree | **[PARTIAL — Batch B pending]** Native macOS `AXUIElement` (`AXPress`), Windows UI Automation (`UIAutomationClient`), and Linux AT-SPI2 backends implemented. *Known bug:* `realtimeLoop.ts` currently reads `elementIndex ?? index ?? 0` (missing snake_case `element_index`); macOS live behavior awaits manual testing. | `get_accessibility_tree` & `perform_accessibility_action` compile and pass unit tests; `element_index` strict error handling scheduled for Batch B. |
| Full-Duplex Live Voice & Barge-In | **[PARTIAL — Batch B / M2 pending]** Live PCM16 mic streaming (`ScriptProcessorNode`) into OpenAI Realtime / Gemini Live inside `VoiceHUD` (**Live Duplex** toggle) with playback flush, unified barge-in hooks, `Esc×2` / kill-switch stop, and real `CostGuard` usage tracking. *Not yet complete:* screen frames (`sendImageFrame`) are not sent to live voice (M2), and adapters still target older model IDs/Beta wire schemas (Batch B item 12). | `Esc×2`, kill switch, barge-in, and `CostGuard` usage accounting verified by tests; live API protocol updates await Batch B. |
| HUD Self-Exclusion & Human Override | **[PARTIAL — Batch B pending]** `main`, `overlay`, and `notch` windows exclude themselves from screenshots (`NSWindowSharingNone` / `WDA_EXCLUDEFROMCAPTURE`); frames are dropped fail-closed when secure input is active, a hard-blocked app is active, or the active bundle ID cannot be determined; audit screenshots auto-prune to 50 receipts. *Known gaps:* mouse-override monitor misses drags/scrolls and has a 500ms agent-event grace window (Batch B item 11); pixel-level blurring of visible unfocused password inputs is not yet implemented. | Fail-closed frame drop, `main` exclusion, and retention pruning verified by Rust tests. |
| Two-Tier Safety, SQLite Allowlist & Nonces | **[ENFORCED — Batch A verified]** Single fail-closed Rust gate (`enforce_os_action_gate`) guards `inject_text`, `capture_selected_text`, `simulate_key_press`, `simulate_scroll`, `open_app`, and `focus_app`; `RealtimeDuplexSession`, `skillStore`, and `undoStack` check halt/session/Tier-1 safety before execution. Medium/High risk actions strictly require single-use SHA-256 `approval_nonce` (legacy `operator_approved: true` rejected). Allowlist persists in SQLite. | Verified by failing-then-passing production-path tests across Rust and Vitest (commits `2f0767f`, `4b8729e`, `b9b0642`, `7be58a8`, `e13382d`). |
| Learned Skills, Undo & Screen Watch | Reusable voice-phrase skills (0 LLM tokens on replay) + built-in Dry-Run Demo, action-level Undo Stack (`"undo that"`), and passive condition watcher (`changed`/`settled`/`text_contains`/`text_gone`) | Say a saved phrase to replay deterministically or `"undo that"` to revert last reversible action |
| Offline Readiness Self-Check | `get_readiness_report()` inspects OS permissions, kill switch, session state, and capture sources offline with zero secret exposure | **Settings → Skydive → Self-Check** reports exact pass/fail status and fix actions |

---

## Tier 3 — Model intelligence

| Capability | Description | Acceptance test |
|---|---|---|
| Multi-provider routing | Supports local Ollama/Qwen plus BYOK AWS Bedrock, Claude, OpenAI, Gemini, OpenAI Realtime, and Gemini Live, with manual switching and explicit missing-key errors (no silent cross-provider fallthrough). | Switching provider preserves conversation context; missing keys return clear errors. |
| Cloud Cost Guard & Sensitive Masking | `CostGuard` enforces session spend caps (`$0.00` = strict local-only mode) inside `orchestrateChat()`; `maskSensitiveText()` redacts Luhn-valid cards, API keys, Bearer tokens, SSNs, and inline passwords before outbound cloud requests. | Setting `$0 (Local)` blocks cloud API calls and falls back to local Ollama or throws a clear lock error. |
| Sensitive-content routing | [Minimum viable version implemented] Explicit pre-send warning in input area whenever recalled memories will be transmitted to a cloud provider (Claude/OpenAI), plus a "Never send memory context to cloud providers" toggle in Settings -> Privacy that strips memories and informs the user. Fuller automated classifier is deferred. | Network-level automated test confirms outbound cloud request body contains zero memory content when toggle is active; visible warning banner renders prior to message transmission. |
| Streaming responses | Tokens stream in, not a blocking wait | No UI freeze on long responses |
| Graceful degradation | If Ollama isn't running or a cloud key is invalid, the app explains clearly and offers a fix, never silently fails | Kill Ollama mid-session, send a message, get an actionable error not a spinner forever |

---

## Tier 4 — Workspace structure

| Capability | Description | Acceptance test |
|---|---|---|
| Project-scoped workspaces | Separate chat + memory scope per project, not one infinite thread | Switching workspace changes both visible history and what memory gets recalled |
| Cross-workspace search | Can still search "everything" when explicitly asked | A global search command surfaces results across all workspaces |
| Archiving | Old workspaces can be archived without deletion | Archived workspace disappears from the switcher but data isn't lost |

---

## Tier 5 — Ambient / proactive (build last, ship opt-in only)

| Capability | Description | Acceptance test |
|---|---|---|
| Pattern noticing | Lightweight background check for repeated questions/files across a session | Never runs as a hidden always-on process without a visible indicator that it's active |
| Proactive nudge | Surfaces a suggestion without being asked, dismissible in one click | Nudges never block the UI or reappear after being dismissed once for that context |
| Full opt-out | Entire tier can be disabled with one toggle, permanently | With it off, zero background CPU/network activity from this feature |

---

## Non-negotiable constraints (apply across every tier)

- **No memory write without visibility** — auto-approve is a setting the user turns on, never the default.
- **No outbound network call the user can't account for** — especially for anything routed to a cloud provider; surface which provider handled each response.
- **No destructive tool action without confirmation** — no exceptions, even for "always allow" scopes (those should still show a lightweight one-line receipt of what ran).
- **Everything in the memory store must be exportable** — plain JSON/markdown export, so the user's data is never locked into the app.

---

## What "advanced" means here

Advanced isn't more features bolted on — it's:
1. Memory the user actually trusts because they can see and correct it.
2. Tool access that feels safe because approvals are real, not theater.
3. Model routing that's invisible when it's working and explicit when it matters (cost, privacy, quality).

A version of Aeio that nails Tier 0–2 well is already more advanced than most "AI desktop assistant" products on the market today, which mostly stop at Tier 0.