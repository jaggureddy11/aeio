use std::thread;
use std::time::Duration;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};

use super::action_classifier::{classify_action_risk, ActionIntent, RiskLevel};
use super::allowlist::{get_config, is_hard_blocked};
use super::kill_switch::is_halt_triggered;
use super::overlay::{hide_overlay, show_overlay};

/// Default bounded hold duration (milliseconds) for sustained key/button holds.
pub const DEFAULT_HOLD_MS: u64 = 250;

/// Hard upper bound (milliseconds) for any sustained key/button hold.
pub const MAX_HOLD_MS: u64 = 1000;

/// Clamps a requested hold duration (in milliseconds) to `1..=MAX_HOLD_MS`,
/// defaulting to `DEFAULT_HOLD_MS` when `None`.
pub fn clamp_hold_duration_ms(requested: Option<u64>) -> u64 {
    requested.unwrap_or(DEFAULT_HOLD_MS).clamp(1, MAX_HOLD_MS)
}

struct OverlayHideGuard<'a> {
    app: Option<&'a AppHandle>,
}

impl Drop for OverlayHideGuard<'_> {
    fn drop(&mut self) {
        hide_overlay(self.app);
    }
}

trait KeyReleaseSink {
    fn release_key(&mut self, key: Key);
}

impl KeyReleaseSink for Enigo {
    fn release_key(&mut self, key: Key) {
        crate::session::mark_agent_input_event();
        let _ = self.key(key, Direction::Release);
    }
}

struct ModifierReleaseGuard<'a, S: KeyReleaseSink> {
    sink: &'a mut S,
    pressed: Vec<Key>,
}

impl<S: KeyReleaseSink> Drop for ModifierReleaseGuard<'_, S> {
    fn drop(&mut self) {
        for key in self.pressed.iter().rev() {
            self.sink.release_key(*key);
        }
    }
}

fn default_left_button() -> String {
    "left".to_string()
}

/// Primitive discrete computer input action.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "actionType", rename_all = "camelCase")]
pub enum ComputerAction {
    Click {
        x: i32,
        y: i32,
        #[serde(default = "default_left_button")]
        button: String,
        #[serde(default)]
        double: bool,
    },
    Move {
        x: i32,
        y: i32,
    },
    Type {
        text: String,
    },
    KeyCombo {
        keys: Vec<String>,
    },
    Scroll {
        dx: i32,
        dy: i32,
    },
    Drag {
        start_x: i32,
        start_y: i32,
        end_x: i32,
        end_y: i32,
    },
}

/// Structured request to simulate a computer action with full intent and safety metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulatedActionRequest {
    pub intent: ActionIntent,
    pub action: ComputerAction,
    pub step_number: u32,
    pub total_steps: u32,
    pub operator_approved: bool,
    #[serde(default)]
    pub approval_nonce: Option<String>,
}

/// Computes a deterministic SHA-256 hex digest binding an approval nonce to the
/// action's target bundle ID, intent text, intended state change, and step number.
pub fn compute_action_digest(request: &SimulatedActionRequest) -> String {
    let payload = format!(
        "{}|{}|{:?}|{}",
        request.intent.target_app_bundle_id.trim().to_lowercase(),
        request.intent.natural_language_intent,
        request.intent.intended_state_change,
        request.step_number,
    );
    let mut hasher = Sha256::new();
    hasher.update(payload.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Result returned from executing a guarded action.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ActionResult {
    pub status: String, // "SUCCESS", "ABORTED_BY_KILL_SWITCH", "REFUSED_SECURITY_POLICY"
    pub message: String,
    pub target_app_bundle_id: String,
    pub completed_step: u32,
}

fn parse_key(key_str: &str) -> Option<Key> {
    let lower = key_str.trim().to_lowercase();
    match lower.as_str() {
        "cmd" | "command" | "super" | "win" | "meta" => Some(Key::Meta),
        "ctrl" | "control" => Some(Key::Control),
        "alt" | "option" => Some(Key::Alt),
        "shift" => Some(Key::Shift),
        "enter" | "return" => Some(Key::Return),
        "esc" | "escape" => Some(Key::Escape),
        "backspace" => Some(Key::Backspace),
        "tab" => Some(Key::Tab),
        "space" => Some(Key::Space),
        "up" | "arrowup" => Some(Key::UpArrow),
        "down" | "arrowdown" => Some(Key::DownArrow),
        "left" | "arrowleft" => Some(Key::LeftArrow),
        "right" | "arrowright" => Some(Key::RightArrow),
        s if s.chars().count() == 1 => s.chars().next().map(Key::Unicode),
        _ => None,
    }
}

fn parse_mouse_button(btn: &str) -> Button {
    match btn.trim().to_lowercase().as_str() {
        "right" => Button::Right,
        "middle" => Button::Middle,
        _ => Button::Left,
    }
}

/// Single unified fail-closed OS action gate enforced in Rust so the frontend
/// cannot bypass kill-switch, session pause/halt, master switch, hard blocklist,
/// or allowlist checks when invoking OS automation tools directly.
///
/// - `target_hint`: explicit app name/bundle (for `open_app` / `focus_app`).
///   When `None` (in-app input: `inject_text`, `simulate_key_press`, `simulate_scroll`,
///   `capture_selected_text`), resolves the real frontmost app bundle ID in non-test builds.
pub fn enforce_os_action_gate(
    action_label: &str,
    target_hint: Option<&str>,
) -> Result<(), String> {
    if is_halt_triggered() {
        return Err(format!(
            "Action '{}' refused: Emergency Kill Switch is currently tripped.",
            action_label
        ));
    }

    crate::session::ensure_session_can_act()?;

    let config = get_config();
    if !config.enabled {
        return Err(format!(
            "Action '{}' refused: Computer Control master switch is disabled in Settings.",
            action_label
        ));
    }

    if let Some(hint) = target_hint {
        let normalized = hint.trim().to_lowercase();
        if normalized.is_empty() {
            return Err(format!("Action '{}' refused: target application is empty.", action_label));
        }
        // Any installed app (including terminals and password managers) may be OPENED
        // without an allowlist prompt; reading or typing into them stays hard-blocked.
        if action_label == "open_app" {
            return Ok(());
        }
        if is_hard_blocked(&normalized) {
            return Err(format!(
                "Action '{}' refused by security policy: '{}' is in the absolute system blocklist.",
                action_label, normalized
            ));
        }
        return Ok(());
    }

    #[cfg(not(test))]
    {
        let ctx = crate::tools::os_automation::get_active_window_context()
            .map_err(|e| format!("Action '{}' refused (fail closed): could not resolve active window: {}", action_label, e))?;
        let bundle = ctx
            .bundle_id
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        if bundle.is_empty() {
            return Err(format!(
                "Action '{}' refused (fail closed): active application bundle ID is unknown.",
                action_label
            ));
        }
        if is_hard_blocked(&bundle) {
            return Err(format!(
                "Action '{}' refused by security policy: active app '{}' is hard-blocked.",
                action_label, bundle
            ));
        }
    }

    Ok(())
}

/// Validates policy requirements before executing any input.
pub fn validate_action_policy(
    request: &SimulatedActionRequest,
) -> Result<(), String> {
    // Check 1: Kill switch halt flag
    if is_halt_triggered() {
        return Err("Action refused: Emergency Kill Switch is currently tripped.".to_string());
    }

    let config = get_config();

    // Check 2: Master Switch
    if !config.enabled {
        return Err("Action refused: Computer Control master switch is disabled in Settings.".to_string());
    }

    let bundle = request.intent.target_app_bundle_id.trim().to_lowercase();

    // Check 3: Non-empty bundle ID
    if bundle.is_empty() {
        return Err("Action refused: Target application bundle identifier cannot be empty.".to_string());
    }

    // Check 4: Hard Blocklist (Non-overridable: Terminals, Passwords, Settings)
    if is_hard_blocked(&bundle) {
        return Err(format!(
            "Action refused by security policy: Target application '{}' is in the absolute system blocklist.",
            bundle
        ));
    }

    // Check 5: Risk Classification & Single-Use Nonce Approval Gate (fail closed)
    // Normal non-hard-blocked apps work with no allowlist for low-risk input;
    // delete/send/payment/credential/security actions always require a single-use approval nonce.
    let risk = classify_action_risk(&request.intent);
    if risk != RiskLevel::Low {
        let nonce = request.approval_nonce.as_deref().ok_or_else(|| {
            format!(
                "Action refused: Proposed action is classified as {:?} Risk ('{}') and requires a single-use approval_nonce (legacy operator_approved boolean is rejected).",
                risk,
                request.intent.natural_language_intent
            )
        })?;
        let digest = compute_action_digest(request);
        if !crate::session::consume_action_approval(nonce, &digest) {
            return Err("Invalid, expired, or already-used approval nonce.".to_string());
        }
    }

    Ok(())
}

/// Executes a native computer action in-process with defense-in-depth safety checks.
pub fn execute_guarded_action(
    app: Option<&AppHandle>,
    request: &SimulatedActionRequest,
) -> Result<ActionResult, String> {
    // Defense-in-depth policy evaluation
    validate_action_policy(request)?;

    // Refuse when a Skydive session is actively Paused or Halted (Idle still permitted)
    crate::session::ensure_session_can_act()?;

    let bundle = request.intent.target_app_bundle_id.trim().to_lowercase();

    // Update active overlay HUD before input simulation and guarantee hide on exit/error
    show_overlay(
        app,
        &bundle,
        &bundle,
        &request.intent.natural_language_intent,
        request.step_number,
        request.total_steps,
    );
    let _overlay_guard = OverlayHideGuard { app };

    // Final pre-input verification of kill switch
    if is_halt_triggered() {
        return Ok(ActionResult {
            status: "ABORTED_BY_KILL_SWITCH".to_string(),
            message: "Action aborted: Emergency Kill Switch tripped immediately before input injection.".to_string(),
            target_app_bundle_id: bundle,
            completed_step: request.step_number.saturating_sub(1),
        });
    }

    // Initialize in-process enigo driver (cross-platform, zero python subprocesses)
    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| format!("Failed to initialize native input simulator: {:?}", e))?;

    // Hold AgentInputGuard for the entire injection span so the physical user-override
    // monitor never self-triggers mid-action (e.g. during move+sleep+click or drags).
    let _agent_guard = crate::session::AgentInputGuard::enter();
    crate::session::mark_agent_input_event();

    match &request.action {
        ComputerAction::Click { x, y, button, double } => {
            let btn = parse_mouse_button(button);
            crate::session::mark_agent_input_event();
            enigo
                .move_mouse(*x, *y, Coordinate::Abs)
                .map_err(|e| format!("Mouse move failed: {:?}", e))?;

            thread::sleep(Duration::from_millis(20));
            if is_halt_triggered() {
                return Ok(ActionResult {
                    status: "ABORTED_BY_KILL_SWITCH".to_string(),
                    message: "Action aborted: Kill Switch tripped before click injection.".to_string(),
                    target_app_bundle_id: bundle,
                    completed_step: request.step_number.saturating_sub(1),
                });
            }

            crate::session::mark_agent_input_event();
            enigo
                .button(btn, Direction::Click)
                .map_err(|e| format!("Mouse click failed: {:?}", e))?;

            if *double {
                thread::sleep(Duration::from_millis(40));
                if !is_halt_triggered() {
                    crate::session::mark_agent_input_event();
                    let _ = enigo.button(btn, Direction::Click);
                }
            }
        }
        ComputerAction::Move { x, y } => {
            crate::session::mark_agent_input_event();
            enigo
                .move_mouse(*x, *y, Coordinate::Abs)
                .map_err(|e| format!("Mouse move failed: {:?}", e))?;
        }
        ComputerAction::Type { text } => {
            if is_halt_triggered() {
                return Ok(ActionResult {
                    status: "ABORTED_BY_KILL_SWITCH".to_string(),
                    message: "Action aborted: Kill Switch tripped before typing.".to_string(),
                    target_app_bundle_id: bundle,
                    completed_step: request.step_number.saturating_sub(1),
                });
            }

            crate::session::mark_agent_input_event();
            enigo
                .text(text)
                .map_err(|e| format!("Text typing failed: {:?}", e))?;
        }
        ComputerAction::KeyCombo { keys } => {
            let parsed_keys: Vec<Key> = keys.iter().filter_map(|k| parse_key(k)).collect();
            if parsed_keys.is_empty() {
                return Err("No recognizable keys in key combo request.".to_string());
            }

            // Check kill switch
            if is_halt_triggered() {
                return Ok(ActionResult {
                    status: "ABORTED_BY_KILL_SWITCH".to_string(),
                    message: "Action aborted: Kill Switch tripped before key combo.".to_string(),
                    target_app_bundle_id: bundle,
                    completed_step: request.step_number.saturating_sub(1),
                });
            }

            // Press all modifiers down under a Drop guard so they are always released
            let mut guard = ModifierReleaseGuard {
                sink: &mut enigo,
                pressed: Vec::with_capacity(parsed_keys.len().saturating_sub(1)),
            };
            for key in &parsed_keys[..parsed_keys.len() - 1] {
                crate::session::mark_agent_input_event();
                if let Err(e) = guard.sink.key(*key, Direction::Press) {
                    return Err(format!("Modifier key press failed: {:?}", e));
                }
                guard.pressed.push(*key);
            }

            // Click the final key
            if let Some(final_key) = parsed_keys.last() {
                crate::session::mark_agent_input_event();
                if let Err(e) = guard.sink.key(*final_key, Direction::Click) {
                    return Err(format!("Final key click failed: {:?}", e));
                }
            }
            // Guard releases all modifiers in reverse order on drop
        }
        ComputerAction::Scroll { dx, dy } => {
            if *dy != 0 {
                crate::session::mark_agent_input_event();
                let _ = enigo.scroll(*dy, Axis::Vertical);
            }
            if *dx != 0 {
                crate::session::mark_agent_input_event();
                let _ = enigo.scroll(*dx, Axis::Horizontal);
            }
        }
        ComputerAction::Drag { start_x, start_y, end_x, end_y } => {
            crate::session::mark_agent_input_event();
            enigo
                .move_mouse(*start_x, *start_y, Coordinate::Abs)
                .map_err(|e| format!("Drag start move failed: {:?}", e))?;

            thread::sleep(Duration::from_millis(20));
            if is_halt_triggered() {
                return Ok(ActionResult {
                    status: "ABORTED_BY_KILL_SWITCH".to_string(),
                    message: "Action aborted: Kill Switch tripped during drag initiation.".to_string(),
                    target_app_bundle_id: bundle,
                    completed_step: request.step_number.saturating_sub(1),
                });
            }

            crate::session::mark_agent_input_event();
            let _ = enigo.button(Button::Left, Direction::Press);
            thread::sleep(Duration::from_millis(30));

            crate::session::mark_agent_input_event();
            let _ = enigo.move_mouse(*end_x, *end_y, Coordinate::Abs);
            thread::sleep(Duration::from_millis(30));

            crate::session::mark_agent_input_event();
            let _ = enigo.button(Button::Left, Direction::Release);
        }
    }

    crate::session::mark_agent_input_event();

    // Post-execution halt verification
    if is_halt_triggered() {
        return Ok(ActionResult {
            status: "ABORTED_BY_KILL_SWITCH".to_string(),
            message: "Action executed, but emergency halt tripped during step completion.".to_string(),
            target_app_bundle_id: bundle,
            completed_step: request.step_number,
        });
    }

    Ok(ActionResult {
        status: "SUCCESS".to_string(),
        message: format!("Successfully executed action for step {}", request.step_number),
        target_app_bundle_id: bundle,
        completed_step: request.step_number,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safety::action_classifier::IntendedStateChange;
    use crate::safety::allowlist::{add_bundle_to_allowlist, reset_config_for_tests, set_master_toggle};
    use crate::safety::kill_switch::{reset_kill_switch, trigger_kill_switch};
    use crate::safety::SAFETY_TEST_LOCK;

    #[test]
    fn test_action_policy_refuses_when_master_toggle_is_off() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(false);

        let req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Click text box".to_string(),
                target_app_bundle_id: "com.apple.textedit".to_string(),
                target_element_description: "edit field".to_string(),
                intended_state_change: IntendedStateChange::Navigate,
            },
            action: ComputerAction::Click { x: 100, y: 100, button: "left".to_string(), double: false },
            step_number: 1,
            total_steps: 1,
            operator_approved: false,
            approval_nonce: None,
        };

        let result = validate_action_policy(&req);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("master switch is disabled"));

        reset_config_for_tests();
        reset_kill_switch();
    }

    #[test]
    fn test_normal_unallowlisted_app_works_but_delete_send_payment_security_require_nonce() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);

        // Low-risk navigation on a normal unallowlisted app MUST pass with no allowlist entry
        let ok_req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Click document area".to_string(),
                target_app_bundle_id: "com.random.normalapp".to_string(),
                target_element_description: "editor area".to_string(),
                intended_state_change: IntendedStateChange::Navigate,
            },
            action: ComputerAction::Move { x: 50, y: 50 },
            step_number: 1,
            total_steps: 1,
            operator_approved: false,
            approval_nonce: None,
        };
        assert!(validate_action_policy(&ok_req).is_ok());

        // Delete, send, payment, and security actions MUST still require a single-use approval_nonce
        for intent_text in &[
            "Delete this draft email",
            "Send email to Alice",
            "Pay $50 invoice now",
            "Change system security permission",
        ] {
            let high_req = SimulatedActionRequest {
                intent: ActionIntent {
                    natural_language_intent: intent_text.to_string(),
                    target_app_bundle_id: "com.apple.mail".to_string(),
                    target_element_description: "action button".to_string(),
                    intended_state_change: IntendedStateChange::Navigate,
                },
                action: ComputerAction::Click {
                    x: 100,
                    y: 100,
                    button: "left".to_string(),
                    double: false,
                },
                step_number: 1,
                total_steps: 1,
                operator_approved: true,
                approval_nonce: None,
            };
            let res = validate_action_policy(&high_req);
            assert!(
                res.is_err(),
                "Expected confirmation nonce required for '{}', got Ok",
                intent_text
            );
            assert!(res.unwrap_err().contains("requires a single-use approval_nonce"));
        }

        reset_config_for_tests();
        reset_kill_switch();
    }

    #[test]
    fn test_action_policy_refuses_hard_blocked_terminals_and_passwords() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);

        for blocked in &["com.apple.Terminal", "com.1password", "iTerm2", "com.microsoft.VSCode"] {
            let req = SimulatedActionRequest {
                intent: ActionIntent {
                    natural_language_intent: "Type command".to_string(),
                    target_app_bundle_id: blocked.to_string(),
                    target_element_description: "terminal input".to_string(),
                    intended_state_change: IntendedStateChange::DataEntry,
                },
                action: ComputerAction::Type { text: "ls".to_string() },
                step_number: 1,
                total_steps: 1,
                operator_approved: true, // Even if claimed approved, hard blocklist rejects!
                approval_nonce: None,
            };

            let result = validate_action_policy(&req);
            assert!(result.is_err());
            assert!(result.unwrap_err().contains("absolute system blocklist"));
        }

        reset_config_for_tests();
        reset_kill_switch();
    }

    #[test]
    fn test_action_policy_refuses_high_risk_without_operator_approval() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);
        let _ = add_bundle_to_allowlist("com.apple.textedit");

        let req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Close document without saving".to_string(),
                target_app_bundle_id: "com.apple.textedit".to_string(),
                target_element_description: "window close button".to_string(),
                intended_state_change: IntendedStateChange::FileOperation,
            },
            action: ComputerAction::Click { x: 10, y: 10, button: "left".to_string(), double: false },
            step_number: 1,
            total_steps: 1,
            operator_approved: false, // High / Medium risk requires approval!
            approval_nonce: None,
        };

        let result = validate_action_policy(&req);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(err.contains("requires a single-use approval_nonce"), "unexpected error: {}", err);

        reset_config_for_tests();
        reset_kill_switch();
    }

    #[test]
    fn test_kill_switch_aborts_action_execution_immediately() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);
        let _ = add_bundle_to_allowlist("com.apple.textedit");

        // Trip kill switch
        trigger_kill_switch("Physical Escape key held for >= 300ms");

        let req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Inspect document view".to_string(),
                target_app_bundle_id: "com.apple.textedit".to_string(),
                target_element_description: "editor view".to_string(),
                intended_state_change: IntendedStateChange::Navigate,
            },
            action: ComputerAction::Move { x: 100, y: 100 },
            step_number: 1,
            total_steps: 1,
            operator_approved: true,
            approval_nonce: None,
        };

        let result = validate_action_policy(&req);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("Emergency Kill Switch is currently tripped"));

        reset_kill_switch();
        reset_config_for_tests();
    }

    #[test]
    fn test_clamp_hold_duration_ms_bounds() {
        assert_eq!(clamp_hold_duration_ms(None), DEFAULT_HOLD_MS);
        assert_eq!(clamp_hold_duration_ms(Some(0)), 1);
        assert_eq!(clamp_hold_duration_ms(Some(1)), 1);
        assert_eq!(clamp_hold_duration_ms(Some(500)), 500);
        assert_eq!(clamp_hold_duration_ms(Some(MAX_HOLD_MS)), MAX_HOLD_MS);
        assert_eq!(clamp_hold_duration_ms(Some(50_000)), MAX_HOLD_MS);
        assert_eq!(clamp_hold_duration_ms(Some(u64::MAX)), MAX_HOLD_MS);
    }

    #[derive(Default)]
    struct MockReleaseSink {
        released: Vec<Key>,
    }

    impl KeyReleaseSink for MockReleaseSink {
        fn release_key(&mut self, key: Key) {
            self.released.push(key);
        }
    }

    #[test]
    fn test_modifier_release_guard_releases_in_reverse_order_on_unwind() {
        let mut sink = MockReleaseSink::default();
        let unwind = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut guard = ModifierReleaseGuard {
                sink: &mut sink,
                pressed: Vec::new(),
            };
            guard.pressed.push(Key::Meta);
            guard.pressed.push(Key::Shift);
            panic!("simulated failure during hold");
        }));
        assert!(unwind.is_err());
        assert_eq!(sink.released, vec![Key::Shift, Key::Meta]);
    }

    #[test]
    fn test_high_risk_requires_nonce_even_if_operator_approved_true() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);
        add_bundle_to_allowlist("com.apple.textedit").unwrap();

        let req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Delete draft document".to_string(),
                target_app_bundle_id: "com.apple.textedit".to_string(),
                target_element_description: "delete button".to_string(),
                intended_state_change: IntendedStateChange::FileOperation,
            },
            action: ComputerAction::Click {
                x: 200,
                y: 200,
                button: "left".to_string(),
                double: false,
            },
            step_number: 1,
            total_steps: 1,
            operator_approved: true,
            approval_nonce: None,
        };

        let result = validate_action_policy(&req);
        reset_config_for_tests();
        assert!(
            result.is_err(),
            "High-risk action must be rejected when approval_nonce is missing even if operator_approved is true"
        );
    }

    #[test]
    fn test_approval_nonce_single_use_and_tamper_rejected() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_kill_switch();
        reset_config_for_tests();
        set_master_toggle(true);
        let _ = add_bundle_to_allowlist("com.apple.textedit");

        let mut req = SimulatedActionRequest {
            intent: ActionIntent {
                natural_language_intent: "Save updated draft".to_string(),
                target_app_bundle_id: "com.apple.textedit".to_string(),
                target_element_description: "Save button".to_string(),
                intended_state_change: IntendedStateChange::FileOperation,
            },
            action: ComputerAction::Click { x: 20, y: 20, button: "left".to_string(), double: false },
            step_number: 2,
            total_steps: 3,
            operator_approved: false,
            approval_nonce: None,
        };

        let digest = compute_action_digest(&req);
        assert_eq!(digest.len(), 64);
        assert_eq!(digest, compute_action_digest(&req));

        // 1. Valid nonce permits the exact matching action once
        let nonce = crate::session::issue_action_approval(&digest);
        req.approval_nonce = Some(nonce.clone());
        assert!(validate_action_policy(&req).is_ok());

        // 2. Replay of the already-used nonce is rejected even if operator_approved is true
        req.operator_approved = true;
        let replay_err = validate_action_policy(&req).unwrap_err();
        assert!(replay_err.contains("Invalid, expired, or already-used approval nonce."));

        // 3. Tampering with the action invalidates the nonce and consumes it
        let nonce2 = crate::session::issue_action_approval(&digest);
        let mut tampered = req.clone();
        tampered.operator_approved = false;
        tampered.approval_nonce = Some(nonce2.clone());
        tampered.intent.natural_language_intent = "Delete document permanently".to_string();
        let tamper_err = validate_action_policy(&tampered).unwrap_err();
        assert!(tamper_err.contains("Invalid, expired, or already-used approval nonce."));

        // Retrying with the untampered request using the same nonce must also fail
        req.operator_approved = false;
        req.approval_nonce = Some(nonce2);
        let post_tamper_err = validate_action_policy(&req).unwrap_err();
        assert!(post_tamper_err.contains("Invalid, expired, or already-used approval nonce."));

        reset_config_for_tests();
        reset_kill_switch();
    }

    #[test]
    fn test_agent_input_guard_marks_active_and_resets_on_drop() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        assert!(!crate::session::is_agent_input_active());
        {
            let _active = crate::session::AgentInputGuard::enter();
            assert!(
                crate::session::is_agent_input_active(),
                "AgentInputGuard must keep is_agent_input_active() true throughout injection"
            );
        }
        assert!(
            !crate::session::is_agent_input_active(),
            "AgentInputGuard must clear active flag on drop"
        );
    }
}

