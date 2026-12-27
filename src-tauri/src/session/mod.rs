use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

/// Lifecycle mode of the real-time Skydive computer-use session.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionMode {
    Idle,
    Running,
    Paused,
    Halted,
}

/// Whether the agent acts autonomously (`do`) or visually guides the user (`guide`).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    Do,
    Guide,
}

/// Execution pacing preset for computer-use loops.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpeedMode {
    Default,
    Fastest,
}

/// Snapshot of the active Skydive session state.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkydiveSessionState {
    pub mode: SessionMode,
    pub execution_mode: ExecutionMode,
    pub speed_mode: SpeedMode,
    pub pause_reason: Option<String>,
    pub halt_reason: Option<String>,
    pub active_task: Option<String>,
    pub step_count: u32,
    pub started_at_ms: Option<i64>,
    pub user_override_enabled: bool,
    pub secure_input_detected: bool,
}

impl Default for SkydiveSessionState {
    fn default() -> Self {
        Self {
            mode: SessionMode::Idle,
            execution_mode: ExecutionMode::Do,
            speed_mode: SpeedMode::Default,
            pause_reason: None,
            halt_reason: None,
            active_task: None,
            step_count: 0,
            started_at_ms: None,
            user_override_enabled: true,
            secure_input_detected: false,
        }
    }
}

struct ApprovalEntry {
    action_digest: String,
    issued_at_ms: i64,
}

const APPROVAL_TTL_MS: i64 = 5 * 60 * 1000;
/// Short kernel-delivery settle buffer (replaces the old 500ms blind window).
/// Active programmatic input is tracked explicitly via `AGENT_INPUT_ACTIVE_COUNT`.
pub const AGENT_EVENT_GRACE_MS: i64 = 25;
const MONITOR_POLL_INTERVAL_MS: u64 = 50;

static SESSION_STATE: OnceLock<Mutex<SkydiveSessionState>> = OnceLock::new();
static SESSION_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static APPROVAL_NONCES: OnceLock<Mutex<HashMap<String, ApprovalEntry>>> = OnceLock::new();
static MONITOR_GEN: AtomicU64 = AtomicU64::new(0);
static LAST_AGENT_INPUT_MS: AtomicI64 = AtomicI64::new(0);
static AGENT_INPUT_ACTIVE_COUNT: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(0);

fn state_lock() -> &'static Mutex<SkydiveSessionState> {
    SESSION_STATE.get_or_init(|| Mutex::new(SkydiveSessionState::default()))
}

fn approval_store() -> &'static Mutex<HashMap<String, ApprovalEntry>> {
    APPROVAL_NONCES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// Registers the Tauri AppHandle for session transition event emission.
pub fn register_session_app_handle(app: AppHandle) {
    let _ = SESSION_APP_HANDLE.set(app);
}

fn emit_session_changed(app: Option<&AppHandle>, state: &SkydiveSessionState) {
    if let Some(handle) = app.or_else(|| SESSION_APP_HANDLE.get()) {
        let _ = handle.emit("skydive-session-changed", state);
    }
}

/// Marks the start/end of an active programmatic agent input call so the monitor
/// distinguishes agent events from user events without a 500ms blind window.
pub struct AgentInputGuard;

impl AgentInputGuard {
    pub fn enter() -> Self {
        AGENT_INPUT_ACTIVE_COUNT.fetch_add(1, Ordering::SeqCst);
        LAST_AGENT_INPUT_MS.store(now_ms(), Ordering::SeqCst);
        Self
    }
}

impl Drop for AgentInputGuard {
    fn drop(&mut self) {
        LAST_AGENT_INPUT_MS.store(now_ms(), Ordering::SeqCst);
        let _ = AGENT_INPUT_ACTIVE_COUNT.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |v| {
            Some(v.saturating_sub(1))
        });
    }
}

pub fn is_agent_input_active() -> bool {
    AGENT_INPUT_ACTIVE_COUNT.load(Ordering::SeqCst) > 0
}

/// Marks the timestamp of a programmatic input event initiated by Aeio so the
/// physical user override monitor ignores the agent's own mouse moves, clicks, and keystrokes.
pub fn mark_agent_input_event() {
    LAST_AGENT_INPUT_MS.store(now_ms(), Ordering::SeqCst);
}

/// Returns the timestamp (epoch ms) of the last recorded programmatic agent input.
pub fn last_agent_input_ms() -> i64 {
    LAST_AGENT_INPUT_MS.load(Ordering::SeqCst)
}

/// Returns true when `current_ms` is within `grace_ms` after the last agent input event.
pub fn is_within_agent_grace_window(current_ms: i64, last_agent_ms: i64, grace_ms: i64) -> bool {
    last_agent_ms > 0 && current_ms >= last_agent_ms && (current_ms - last_agent_ms) <= grace_ms
}

/// Issues a single-use approval nonce bound to a specific `action_digest`.
pub fn issue_action_approval(action_digest: &str) -> String {
    let nonce = uuid::Uuid::new_v4().to_string();
    let ts = now_ms();
    let mut store = approval_store().lock().unwrap_or_else(|e| e.into_inner());
    // Prune expired entries to bound memory usage
    store.retain(|_, entry| ts - entry.issued_at_ms <= APPROVAL_TTL_MS);
    store.insert(
        nonce.clone(),
        ApprovalEntry {
            action_digest: action_digest.trim().to_string(),
            issued_at_ms: ts,
        },
    );
    nonce
}

/// Consumes a single-use approval nonce if it exists, has not expired, and matches `action_digest`.
/// Always removes the nonce on lookup attempt (preventing replay attacks).
pub fn consume_action_approval(nonce: &str, action_digest: &str) -> bool {
    let trimmed_nonce = nonce.trim();
    if trimmed_nonce.is_empty() {
        return false;
    }
    let ts = now_ms();
    let mut store = approval_store().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(entry) = store.remove(trimmed_nonce) {
        let not_expired = ts >= entry.issued_at_ms && (ts - entry.issued_at_ms) <= APPROVAL_TTL_MS;
        return not_expired && entry.action_digest == action_digest.trim();
    }
    false
}

/// Extended override signal evaluator including drag and scroll detection.
pub fn evaluate_override_signal_extended(
    secure_input_enabled: bool,
    mouse_moved: bool,
    mouse_clicked: bool,
    mouse_dragged: bool,
    mouse_scrolled: bool,
    key_pressed: bool,
    agent_input_suppressed: bool,
) -> Option<&'static str> {
    if secure_input_enabled {
        return Some("Secure password input detected");
    }
    if agent_input_suppressed {
        return None;
    }
    if mouse_clicked {
        return Some("User took control");
    }
    if mouse_dragged {
        return Some("User dragged mouse");
    }
    if mouse_scrolled {
        return Some("User scrolled");
    }
    if mouse_moved {
        return Some("User moved mouse");
    }
    if key_pressed {
        return Some("User pressed key");
    }
    None
}

/// Pure helper deciding whether the physical override monitor should pause the session.
pub fn evaluate_override_signal(
    secure_input_enabled: bool,
    mouse_moved: bool,
    mouse_clicked: bool,
    key_pressed: bool,
    within_agent_grace: bool,
) -> Option<&'static str> {
    evaluate_override_signal_extended(
        secure_input_enabled,
        mouse_moved,
        mouse_clicked,
        false,
        false,
        key_pressed,
        within_agent_grace,
    )
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(state_id: i32, event_type: u32) -> f64;
}

#[cfg(target_os = "macos")]
#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> bool;
}

#[cfg(target_os = "macos")]
fn query_secure_input() -> bool {
    unsafe { IsSecureEventInputEnabled() }
}

#[cfg(not(target_os = "macos"))]
fn query_secure_input() -> bool {
    false
}

fn spawn_override_monitor(gen: u64) {
    let _ = std::thread::Builder::new()
        .name(format!("skydive-override-monitor-{}", gen))
        .spawn(move || {
            #[cfg(target_os = "macos")]
            let (mut prev_move, mut prev_click, mut prev_drag, mut prev_scroll, mut prev_key) = unsafe {
                const STATE_HID_SYSTEM: i32 = 1;
                const EVT_LEFT_DOWN: u32 = 1;
                const EVT_RIGHT_DOWN: u32 = 3;
                const EVT_MOUSE_MOVED: u32 = 5;
                const EVT_LEFT_DRAGGED: u32 = 6;
                const EVT_RIGHT_DRAGGED: u32 = 7;
                const EVT_KEY_DOWN: u32 = 10;
                const EVT_SCROLL_WHEEL: u32 = 22;
                (
                    CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_MOUSE_MOVED),
                    CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_LEFT_DOWN)
                        .min(CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_RIGHT_DOWN)),
                    CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_LEFT_DRAGGED)
                        .min(CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_RIGHT_DRAGGED)),
                    CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_SCROLL_WHEEL),
                    CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_KEY_DOWN),
                )
            };

            loop {
                std::thread::sleep(Duration::from_millis(MONITOR_POLL_INTERVAL_MS));

                // Exit cleanly if session generation changed (paused/stopped/restarted)
                if MONITOR_GEN.load(Ordering::SeqCst) != gen {
                    break;
                }

                // Check if session is still Running with override enabled
                {
                    let state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
                    if state.mode != SessionMode::Running || !state.user_override_enabled {
                        break;
                    }
                }

                let secure_input = query_secure_input();
                let current_ms = now_ms();
                let agent_suppressed = is_agent_input_active()
                    || is_within_agent_grace_window(
                        current_ms,
                        last_agent_input_ms(),
                        AGENT_EVENT_GRACE_MS,
                    );

                #[cfg(target_os = "macos")]
                let (mouse_moved, mouse_clicked, mouse_dragged, mouse_scrolled, key_pressed) = unsafe {
                    const STATE_HID_SYSTEM: i32 = 1;
                    const EVT_LEFT_DOWN: u32 = 1;
                    const EVT_RIGHT_DOWN: u32 = 3;
                    const EVT_MOUSE_MOVED: u32 = 5;
                    const EVT_LEFT_DRAGGED: u32 = 6;
                    const EVT_RIGHT_DRAGGED: u32 = 7;
                    const EVT_KEY_DOWN: u32 = 10;
                    const EVT_SCROLL_WHEEL: u32 = 22;
                    let curr_move =
                        CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_MOUSE_MOVED);
                    let curr_click = CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_LEFT_DOWN)
                        .min(CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_RIGHT_DOWN));
                    let curr_drag = CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_LEFT_DRAGGED)
                        .min(CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_RIGHT_DRAGGED));
                    let curr_scroll =
                        CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_SCROLL_WHEEL);
                    let curr_key =
                        CGEventSourceSecondsSinceLastEventType(STATE_HID_SYSTEM, EVT_KEY_DOWN);

                    let moved = curr_move < prev_move;
                    let clicked = curr_click < prev_click;
                    let dragged = curr_drag < prev_drag;
                    let scrolled = curr_scroll < prev_scroll;
                    let keyed = curr_key < prev_key;

                    prev_move = curr_move;
                    prev_click = curr_click;
                    prev_drag = curr_drag;
                    prev_scroll = curr_scroll;
                    prev_key = curr_key;
                    (moved, clicked, dragged, scrolled, keyed)
                };

                #[cfg(not(target_os = "macos"))]
                let (mouse_moved, mouse_clicked, mouse_dragged, mouse_scrolled, key_pressed) =
                    (false, false, false, false, false);

                if let Some(reason) = evaluate_override_signal_extended(
                    secure_input,
                    mouse_moved,
                    mouse_clicked,
                    mouse_dragged,
                    mouse_scrolled,
                    key_pressed,
                    agent_suppressed,
                ) {
                    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
                    if MONITOR_GEN.load(Ordering::SeqCst) != gen || state.mode != SessionMode::Running {
                        break;
                    }
                    state.mode = SessionMode::Paused;
                    state.pause_reason = Some(reason.to_string());
                    if secure_input {
                        state.secure_input_detected = true;
                    }
                    let snapshot = state.clone();
                    drop(state);
                    MONITOR_GEN.fetch_add(1, Ordering::SeqCst);
                    emit_session_changed(None, &snapshot);
                    break;
                } else {
                    // Clear secure_input_detected if it resolved while running
                    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
                    if state.secure_input_detected && !secure_input {
                        state.secure_input_detected = false;
                        let snapshot = state.clone();
                        drop(state);
                        emit_session_changed(None, &snapshot);
                    }
                }
            }
        });
}

fn stop_override_monitor() {
    MONITOR_GEN.fetch_add(1, Ordering::SeqCst);
}

/// Returns a snapshot of the current Skydive session state.
pub fn get_session_state() -> SkydiveSessionState {
    state_lock().lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Starts or restarts a Skydive session in `Running` mode.
pub fn start_session(
    app: Option<&AppHandle>,
    active_task: Option<String>,
    execution_mode: Option<ExecutionMode>,
    speed_mode: Option<SpeedMode>,
    user_override_enabled: Option<bool>,
) -> SkydiveSessionState {
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    state.mode = SessionMode::Running;
    if let Some(exec) = execution_mode {
        state.execution_mode = exec;
    }
    if let Some(spd) = speed_mode {
        state.speed_mode = spd;
    }
    if let Some(override_flag) = user_override_enabled {
        state.user_override_enabled = override_flag;
    }
    state.active_task = active_task;
    state.pause_reason = None;
    state.halt_reason = None;
    state.step_count = 0;
    state.started_at_ms = Some(now_ms());
    state.secure_input_detected = query_secure_input();

    let should_monitor = state.user_override_enabled;
    let snapshot = state.clone();
    drop(state);

    let gen = MONITOR_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if should_monitor && cfg!(not(test)) {
        spawn_override_monitor(gen);
    }

    emit_session_changed(app, &snapshot);
    snapshot
}

/// Pauses an active session with an optional human-readable reason.
pub fn pause_session(app: Option<&AppHandle>, reason: Option<String>) -> SkydiveSessionState {
    stop_override_monitor();
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    if state.mode != SessionMode::Halted {
        state.mode = SessionMode::Paused;
        state.pause_reason = Some(reason.unwrap_or_else(|| "Paused by user".to_string()));
    }
    let snapshot = state.clone();
    drop(state);
    emit_session_changed(app, &snapshot);
    snapshot
}

/// Resumes a paused session back into `Running` mode.
/// Refuses to resume if the session is halted or if the emergency kill switch is tripped.
pub fn resume_session(app: Option<&AppHandle>) -> Result<SkydiveSessionState, String> {
    if crate::safety::kill_switch::is_halt_triggered() {
        return Err("Cannot resume session: Emergency Kill Switch is currently tripped.".to_string());
    }

    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    if state.mode == SessionMode::Halted {
        return Err(format!(
            "Cannot resume a halted session ({}). Start a new session instead.",
            state.halt_reason.as_deref().unwrap_or("halted")
        ));
    }

    let secure_input = query_secure_input();
    state.secure_input_detected = secure_input;
    if secure_input {
        state.mode = SessionMode::Paused;
        state.pause_reason = Some("Secure password input detected".to_string());
        let snapshot = state.clone();
        drop(state);
        emit_session_changed(app, &snapshot);
        return Err("Cannot resume while secure password input is active.".to_string());
    }

    state.mode = SessionMode::Running;
    state.pause_reason = None;
    if state.started_at_ms.is_none() {
        state.started_at_ms = Some(now_ms());
    }
    let should_monitor = state.user_override_enabled;
    let snapshot = state.clone();
    drop(state);

    let gen = MONITOR_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if should_monitor && cfg!(not(test)) {
        spawn_override_monitor(gen);
    }

    emit_session_changed(app, &snapshot);
    Ok(snapshot)
}

/// Stops the current session. When `halt` is true, transitions to `Halted`; otherwise returns to `Idle`.
pub fn stop_session(
    app: Option<&AppHandle>,
    halt: bool,
    reason: Option<String>,
) -> SkydiveSessionState {
    stop_override_monitor();
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    if halt {
        state.mode = SessionMode::Halted;
        state.halt_reason = Some(reason.unwrap_or_else(|| "Halted by operator".to_string()));
        state.pause_reason = None;
    } else {
        state.mode = SessionMode::Idle;
        state.pause_reason = None;
        state.halt_reason = None;
        state.active_task = None;
        state.started_at_ms = None;
        state.step_count = 0;
        state.secure_input_detected = false;
    }
    let snapshot = state.clone();
    drop(state);
    emit_session_changed(app, &snapshot);
    snapshot
}

/// Updates session configuration options without resetting running progress.
pub fn set_options(
    app: Option<&AppHandle>,
    execution_mode: Option<ExecutionMode>,
    speed_mode: Option<SpeedMode>,
    user_override_enabled: Option<bool>,
) -> SkydiveSessionState {
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(exec) = execution_mode {
        state.execution_mode = exec;
    }
    if let Some(spd) = speed_mode {
        state.speed_mode = spd;
    }
    let prev_override = state.user_override_enabled;
    if let Some(override_flag) = user_override_enabled {
        state.user_override_enabled = override_flag;
    }
    let is_running = state.mode == SessionMode::Running;
    let new_override = state.user_override_enabled;
    let snapshot = state.clone();
    drop(state);

    if is_running && prev_override != new_override {
        let gen = MONITOR_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        if new_override && cfg!(not(test)) {
            spawn_override_monitor(gen);
        }
    }

    emit_session_changed(app, &snapshot);
    snapshot
}

/// Increments the step counter on the active session.
pub fn increment_step_count(app: Option<&AppHandle>) -> u32 {
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    state.step_count = state.step_count.saturating_add(1);
    let count = state.step_count;
    let snapshot = state.clone();
    drop(state);
    emit_session_changed(app, &snapshot);
    count
}

/// Guard called before executing programmatic desktop input actions.
/// Allows execution when the session is `Idle` (for direct standalone commands) or `Running`,
/// and refuses when `Paused`, `Halted`, or when the emergency kill switch is tripped.
pub fn ensure_session_can_act() -> Result<(), String> {
    if crate::safety::kill_switch::is_halt_triggered() {
        return Err("Action refused: Emergency Kill Switch is currently tripped.".to_string());
    }
    let state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    match state.mode {
        SessionMode::Paused => Err(format!(
            "Action refused: Skydive session is paused ({}).",
            state.pause_reason.as_deref().unwrap_or("paused")
        )),
        SessionMode::Halted => Err(format!(
            "Action refused: Skydive session is halted ({}).",
            state.halt_reason.as_deref().unwrap_or("halted")
        )),
        SessionMode::Idle | SessionMode::Running => Ok(()),
    }
}

#[cfg(test)]
pub fn reset_session_for_tests() {
    stop_override_monitor();
    let mut state = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    *state = SkydiveSessionState::default();
    LAST_AGENT_INPUT_MS.store(0, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safety::SAFETY_TEST_LOCK;

    #[test]
    fn test_session_lifecycle_transitions() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        crate::safety::kill_switch::reset_kill_switch();
        reset_session_for_tests();

        let initial = get_session_state();
        assert_eq!(initial.mode, SessionMode::Idle);

        let started = start_session(
            None,
            Some("Draft quarterly summary".to_string()),
            Some(ExecutionMode::Guide),
            Some(SpeedMode::Fastest),
            Some(true),
        );
        assert_eq!(started.mode, SessionMode::Running);
        assert_eq!(started.execution_mode, ExecutionMode::Guide);
        assert_eq!(started.speed_mode, SpeedMode::Fastest);
        assert_eq!(started.active_task.as_deref(), Some("Draft quarterly summary"));
        assert!(started.started_at_ms.is_some());
        assert!(ensure_session_can_act().is_ok());

        let paused = pause_session(None, Some("User moved mouse".to_string()));
        assert_eq!(paused.mode, SessionMode::Paused);
        assert_eq!(paused.pause_reason.as_deref(), Some("User moved mouse"));
        assert!(ensure_session_can_act().is_err());

        let resumed = resume_session(None).expect("resume should succeed");
        assert_eq!(resumed.mode, SessionMode::Running);
        assert!(resumed.pause_reason.is_none());
        assert!(ensure_session_can_act().is_ok());

        let opts = set_options(None, Some(ExecutionMode::Do), None, Some(false));
        assert_eq!(opts.execution_mode, ExecutionMode::Do);
        assert!(!opts.user_override_enabled);

        let halted = stop_session(None, true, Some("Safety abort".to_string()));
        assert_eq!(halted.mode, SessionMode::Halted);
        assert_eq!(halted.halt_reason.as_deref(), Some("Safety abort"));
        assert!(resume_session(None).is_err());
        assert!(ensure_session_can_act().is_err());

        let stopped = stop_session(None, false, None);
        assert_eq!(stopped.mode, SessionMode::Idle);
        assert!(ensure_session_can_act().is_ok());

        reset_session_for_tests();
    }

    #[test]
    fn test_approval_nonce_is_single_use_and_digest_bound() {
        let nonce = issue_action_approval("sha256:click-save-btn");
        assert!(!nonce.is_empty());

        // Wrong digest must fail AND consume nonce (no brute-force/replay)
        assert!(!consume_action_approval(&nonce, "sha256:wrong-action"));
        assert!(!consume_action_approval(&nonce, "sha256:click-save-btn"));

        // Matching digest succeeds exactly once
        let nonce2 = issue_action_approval("sha256:type-hello");
        assert!(consume_action_approval(&nonce2, "sha256:type-hello"));
        assert!(!consume_action_approval(&nonce2, "sha256:type-hello"));

        // Empty nonce rejected
        assert!(!consume_action_approval("", "sha256:type-hello"));
    }

    #[test]
    fn test_override_signal_logic_and_grace_window() {
        assert_eq!(
            evaluate_override_signal(true, false, false, false, true),
            Some("Secure password input detected")
        );
        // Agent's own events inside grace window are ignored
        assert_eq!(evaluate_override_signal(false, true, true, true, true), None);
        // Physical user events outside grace window auto-pause
        assert_eq!(
            evaluate_override_signal(false, true, false, false, false),
            Some("User moved mouse")
        );
        assert_eq!(
            evaluate_override_signal(false, false, true, false, false),
            Some("User took control")
        );
        assert_eq!(
            evaluate_override_signal(false, false, false, true, false),
            Some("User pressed key")
        );

        assert!(is_within_agent_grace_window(1200, 1000, 500));
        assert!(!is_within_agent_grace_window(1600, 1000, 500));
        assert!(!is_within_agent_grace_window(1000, 0, 500));

        // No 500ms blind window: 50ms after agent action is NOT suppressed
        assert!(AGENT_EVENT_GRACE_MS <= 25);
        assert!(!is_within_agent_grace_window(1050, 1000, AGENT_EVENT_GRACE_MS));

        // Drag and scroll trigger immediate pause
        assert_eq!(
            evaluate_override_signal_extended(false, false, false, true, false, false, false),
            Some("User dragged mouse")
        );
        assert_eq!(
            evaluate_override_signal_extended(false, false, false, false, true, false, false),
            Some("User scrolled")
        );

        // Scoped AgentInputGuard toggles active state cleanly
        assert!(!is_agent_input_active());
        {
            let _guard = AgentInputGuard::enter();
            assert!(is_agent_input_active());
        }
        assert!(!is_agent_input_active());
    }
}
