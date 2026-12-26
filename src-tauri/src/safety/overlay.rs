use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter, Manager};

/// State payload for the visible active-control overlay HUD.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[derive(Default)]
pub struct ControlOverlayState {
    pub is_active: bool,
    pub target_app_name: String,
    pub target_app_bundle_id: String,
    pub declared_intent: String,
    pub current_step: u32,
    pub total_steps: u32,
    pub kill_switch_triggered: bool,
    pub kill_switch_reason: Option<String>,
}


/// Typed visual annotation rendered on the transparent desktop overlay.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OverlayAnnotation {
    pub id: String,
    /// One of: "highlight" | "circle" | "arrow" | "callout" | "ripple" | "guide_step"
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub to_x: Option<f64>,
    pub to_y: Option<f64>,
    pub label: Option<String>,
    pub color: Option<String>,
    pub step_number: Option<u32>,
    pub expires_at_ms: Option<i64>,
}

/// Virtual cursor indicator state rendered on the transparent overlay.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VirtualCursorState {
    pub x: f64,
    pub y: f64,
    /// One of: "idle" | "moving" | "clicking" | "pointing" | "waiting"
    pub state: String,
    pub label: Option<String>,
    pub visible: bool,
}

impl Default for VirtualCursorState {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            state: "idle".to_string(),
            label: None,
            visible: false,
        }
    }
}

/// Combined payload emitted on `overlay-annotations-changed`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct OverlayAnnotationsPayload {
    pub annotations: Vec<OverlayAnnotation>,
    pub cursor: VirtualCursorState,
    pub interactive: bool,
}

static OVERLAY_STATE: LazyLock<Mutex<ControlOverlayState>> =
    LazyLock::new(|| Mutex::new(ControlOverlayState::default()));

static OVERLAY_ANNOTATIONS: LazyLock<Mutex<OverlayAnnotationsPayload>> =
    LazyLock::new(|| Mutex::new(OverlayAnnotationsPayload::default()));

/// Excludes a Tauri window from OS screen capture / screenshots so the AI never
/// observes or clicks its own HUD or notch controls.
///
/// - macOS: sets `[ns_window setSharingType:NSWindowSharingNone]` (0) with null checks.
/// - Windows: calls `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` (0x11) with null checks.
/// - Linux/other: safe no-op.
pub fn exclude_window_from_capture(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        if let Ok(ns_window) = window.ns_window() {
            unsafe {
                macos::set_ns_window_sharing_none(ns_window);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;
        #[link(name = "user32")]
        extern "system" {
            fn SetWindowDisplayAffinity(hwnd: *mut std::ffi::c_void, dw_affinity: u32) -> i32;
        }
        if let Ok(hwnd) = window.hwnd() {
            let raw = hwnd.0 as *mut std::ffi::c_void;
            if !raw.is_null() {
                unsafe {
                    let _ = SetWindowDisplayAffinity(raw, WDA_EXCLUDEFROMCAPTURE);
                }
            }
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = window;
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_char, c_void};

    /// `NSWindowSharingNone = 0` in AppKit.
    const NS_WINDOW_SHARING_NONE: usize = 0;

    #[link(name = "objc")]
    extern "C" {
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    /// Safely calls `[ns_window setSharingType:0]`. No-ops on a null window pointer or selector.
    pub unsafe fn set_ns_window_sharing_none(ns_window: *mut c_void) {
        if ns_window.is_null() {
            return;
        }
        let pool = objc_autoreleasePoolPush();
        let sel = sel_registerName(b"setSharingType:\0".as_ptr() as *const c_char);
        if !sel.is_null() {
            let msg_send_usize: extern "C" fn(*mut c_void, *mut c_void, usize) =
                std::mem::transmute(objc_msgSend as *const c_void);
            msg_send_usize(ns_window, sel, NS_WINDOW_SHARING_NONE);
        }
        objc_autoreleasePoolPop(pool);
    }
}

fn emit_annotations_changed(app: Option<&AppHandle>, payload: &OverlayAnnotationsPayload) {
    if let Some(app) = app {
        let _ = app.emit("overlay-annotations-changed", payload);
    }
}

fn position_overlay_fullscreen_logical(window: &tauri::WebviewWindow) {
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let scale = monitor.scale_factor().max(1.0);
        let size = monitor.size();
        let pos = monitor.position();
        let logical_w = size.width as f64 / scale;
        let logical_h = size.height as f64 / scale;
        let logical_x = pos.x as f64 / scale;
        let logical_y = pos.y as f64 / scale;
        let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition {
            x: logical_x,
            y: logical_y,
        }));
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize {
            width: logical_w,
            height: logical_h,
        }));
    }
    exclude_window_from_capture(window);
    let _ = window.set_always_on_top(true);
    let _ = window.show();
}

/// Replaces the current overlay annotations list and emits `overlay-annotations-changed`.
pub fn set_overlay_annotations(
    app: Option<&AppHandle>,
    annotations: Vec<OverlayAnnotation>,
) -> OverlayAnnotationsPayload {
    let mut guard = OVERLAY_ANNOTATIONS.lock().unwrap_or_else(|e| e.into_inner());
    guard.annotations = annotations;
    let payload = guard.clone();
    drop(guard);

    if let Some(app) = app {
        if !payload.annotations.is_empty() {
            if let Some(window) = app.get_webview_window("overlay") {
                position_overlay_fullscreen_logical(&window);
                let _ = window.set_ignore_cursor_events(!payload.interactive);
            }
        }
    }
    emit_annotations_changed(app, &payload);
    payload
}

/// Clears all overlay annotations and hides the virtual cursor.
pub fn clear_overlay_annotations(app: Option<&AppHandle>) -> OverlayAnnotationsPayload {
    let mut guard = OVERLAY_ANNOTATIONS.lock().unwrap_or_else(|e| e.into_inner());
    guard.annotations.clear();
    guard.cursor.visible = false;
    guard.cursor.state = "idle".to_string();
    guard.interactive = false;
    let payload = guard.clone();
    drop(guard);

    if let Some(app) = app {
        if let Some(window) = app.get_webview_window("overlay") {
            let _ = window.set_ignore_cursor_events(true);
        }
    }
    emit_annotations_changed(app, &payload);
    payload
}

/// Updates the virtual cursor state rendered on the overlay.
pub fn set_virtual_cursor(
    app: Option<&AppHandle>,
    cursor: VirtualCursorState,
) -> OverlayAnnotationsPayload {
    let mut guard = OVERLAY_ANNOTATIONS.lock().unwrap_or_else(|e| e.into_inner());
    let should_show = cursor.visible;
    guard.cursor = cursor;
    let payload = guard.clone();
    drop(guard);

    if let Some(app) = app {
        if should_show {
            if let Some(window) = app.get_webview_window("overlay") {
                position_overlay_fullscreen_logical(&window);
                let _ = window.set_ignore_cursor_events(!payload.interactive);
            }
        }
    }
    emit_annotations_changed(app, &payload);
    payload
}

/// Toggles whether the overlay window intercepts mouse/cursor events.
pub fn set_overlay_interactive(
    app: Option<&AppHandle>,
    interactive: bool,
) -> Result<OverlayAnnotationsPayload, String> {
    let mut guard = OVERLAY_ANNOTATIONS.lock().unwrap_or_else(|e| e.into_inner());
    guard.interactive = interactive;
    let payload = guard.clone();
    drop(guard);

    if let Some(app) = app {
        if let Some(window) = app.get_webview_window("overlay") {
            window
                .set_ignore_cursor_events(!interactive)
                .map_err(|e| format!("Failed to update overlay cursor pass-through: {}", e))?;
        }
    }
    emit_annotations_changed(app, &payload);
    Ok(payload)
}

/// Returns the current annotation, virtual cursor, and interactivity state.
pub fn get_overlay_annotations_state() -> OverlayAnnotationsPayload {
    OVERLAY_ANNOTATIONS.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Shows the active-control overlay with the specified target application and intent.
/// Also positions and displays the transparent, click-through, always-on-top overlay window if available.
pub fn show_overlay(
    app: Option<&AppHandle>,
    target_app_name: &str,
    target_app_bundle_id: &str,
    declared_intent: &str,
    current_step: u32,
    total_steps: u32,
) -> ControlOverlayState {
    let mut state = OVERLAY_STATE.lock().unwrap();
    state.is_active = true;
    state.target_app_name = target_app_name.to_string();
    state.target_app_bundle_id = target_app_bundle_id.to_string();
    state.declared_intent = declared_intent.to_string();
    state.current_step = current_step;
    state.total_steps = total_steps;

    let cloned = state.clone();
    drop(state);

    if let Some(app) = app {
        if let Some(window) = app.get_webview_window("overlay") {
            // Position at top center of primary display using DPI-aware logical coordinates
            if let Ok(Some(monitor)) = window.primary_monitor() {
                let scale = monitor.scale_factor().max(1.0);
                let screen_size = monitor.size();
                let logical_screen_w = screen_size.width as f64 / scale;
                let logical_pos = monitor.position();
                let logical_origin_x = logical_pos.x as f64 / scale;
                let logical_origin_y = logical_pos.y as f64 / scale;
                let bar_width = 1050.0_f64.min(logical_screen_w);
                let x = logical_origin_x
                    + if logical_screen_w > bar_width {
                        (logical_screen_w - bar_width) / 2.0
                    } else {
                        0.0
                    };
                let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize {
                    width: bar_width,
                    height: 56.0,
                }));
                let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition {
                    x,
                    y: logical_origin_y,
                }));
            }
            let interactive = OVERLAY_ANNOTATIONS
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .interactive;
            exclude_window_from_capture(&window);
            let _ = window.set_always_on_top(true);
            let _ = window.set_ignore_cursor_events(!interactive);
            let _ = window.show();
        }
        let _ = app.emit("overlay-state-changed", &cloned);
    }

    cloned
}

/// Updates the active-control overlay's progress or declared intent.
pub fn update_overlay(
    app: Option<&AppHandle>,
    target_app_name: Option<String>,
    declared_intent: Option<String>,
    current_step: Option<u32>,
    total_steps: Option<u32>,
) -> ControlOverlayState {
    let mut state = OVERLAY_STATE.lock().unwrap();
    if let Some(name) = target_app_name {
        state.target_app_name = name;
    }
    if let Some(intent) = declared_intent {
        state.declared_intent = intent;
    }
    if let Some(step) = current_step {
        state.current_step = step;
    }
    if let Some(total) = total_steps {
        state.total_steps = total;
    }

    let cloned = state.clone();
    drop(state);

    if let Some(app) = app {
        let _ = app.emit("overlay-state-changed", &cloned);
    }

    cloned
}

/// Hides the active-control overlay and hides the dedicated window.
pub fn hide_overlay(app: Option<&AppHandle>) -> ControlOverlayState {
    let mut state = OVERLAY_STATE.lock().unwrap();
    state.is_active = false;

    let cloned = state.clone();
    drop(state);

    if let Some(app) = app {
        if let Some(window) = app.get_webview_window("overlay") {
            let _ = window.hide();
        }
        let _ = app.emit("overlay-state-changed", &cloned);
    }

    cloned
}

/// Returns the current active-control overlay state.
pub fn get_overlay_state() -> ControlOverlayState {
    OVERLAY_STATE.lock().unwrap().clone()
}

/// Notifies the overlay that the emergency kill switch has been tripped.
pub fn notify_kill_switch_on_overlay(app: Option<&AppHandle>, reason: &str) -> ControlOverlayState {
    let mut state = OVERLAY_STATE.lock().unwrap();
    state.kill_switch_triggered = true;
    state.kill_switch_reason = Some(reason.to_string());

    let cloned = state.clone();
    drop(state);

    if let Some(app) = app {
        let _ = app.emit("overlay-state-changed", &cloned);
    }

    cloned
}

/// Clears the kill switch status on the overlay state.
pub fn reset_kill_switch_on_overlay(app: Option<&AppHandle>) -> ControlOverlayState {
    let mut state = OVERLAY_STATE.lock().unwrap();
    state.kill_switch_triggered = false;
    state.kill_switch_reason = None;

    let cloned = state.clone();
    drop(state);

    if let Some(app) = app {
        let _ = app.emit("overlay-state-changed", &cloned);
    }

    cloned
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_overlay_state_lifecycle() {
        let _guard = crate::safety::SAFETY_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        // Reset state
        reset_kill_switch_on_overlay(None);
        hide_overlay(None);
        let initial = get_overlay_state();
        assert!(!initial.is_active);

        // Show overlay
        let shown = show_overlay(
            None,
            "TextEdit",
            "com.apple.TextEdit",
            "Close document window",
            1,
            2,
        );
        assert!(shown.is_active);
        assert_eq!(shown.target_app_name, "TextEdit");
        assert_eq!(shown.target_app_bundle_id, "com.apple.TextEdit");
        assert_eq!(shown.declared_intent, "Close document window");
        assert_eq!(shown.current_step, 1);
        assert_eq!(shown.total_steps, 2);
        assert!(!shown.kill_switch_triggered);

        // Update step
        let updated = update_overlay(None, None, Some("Click Save".to_string()), Some(2), None);
        assert_eq!(updated.current_step, 2);
        assert_eq!(updated.declared_intent, "Click Save");
        assert_eq!(updated.target_app_name, "TextEdit");

        // Notify kill switch
        let tripped = notify_kill_switch_on_overlay(None, "Escape key held for >= 300ms");
        assert!(tripped.kill_switch_triggered);
        assert_eq!(
            tripped.kill_switch_reason,
            Some("Escape key held for >= 300ms".to_string())
        );

        // Reset kill switch
        let reset = reset_kill_switch_on_overlay(None);
        assert!(!reset.kill_switch_triggered);
        assert_eq!(reset.kill_switch_reason, None);

        // Hide overlay
        let hidden = hide_overlay(None);
        assert!(!hidden.is_active);
    }

    #[test]
    fn test_overlay_annotations_and_virtual_cursor_lifecycle() {
        let cleared = clear_overlay_annotations(None);
        assert!(cleared.annotations.is_empty());
        assert!(!cleared.cursor.visible);
        assert!(!cleared.interactive);

        let ann = OverlayAnnotation {
            id: "ann-1".to_string(),
            kind: "guide_step".to_string(),
            x: 120.0,
            y: 240.0,
            width: Some(80.0),
            height: Some(36.0),
            to_x: None,
            to_y: None,
            label: Some("Click Save".to_string()),
            color: Some("#3b82f6".to_string()),
            step_number: Some(1),
            expires_at_ms: None,
        };
        let after_set = set_overlay_annotations(None, vec![ann.clone()]);
        assert_eq!(after_set.annotations.len(), 1);
        assert_eq!(after_set.annotations[0].id, "ann-1");

        let after_cursor = set_virtual_cursor(
            None,
            VirtualCursorState {
                x: 160.0,
                y: 258.0,
                state: "clicking".to_string(),
                label: Some("Aeio".to_string()),
                visible: true,
            },
        );
        assert!(after_cursor.cursor.visible);
        assert_eq!(after_cursor.cursor.state, "clicking");

        let after_interactive = set_overlay_interactive(None, true).unwrap();
        assert!(after_interactive.interactive);

        let final_state = clear_overlay_annotations(None);
        assert!(final_state.annotations.is_empty());
        assert!(!final_state.cursor.visible);
        assert!(!final_state.interactive);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn test_exclude_window_null_pointer_is_safe_noop() {
        unsafe {
            macos::set_ns_window_sharing_none(std::ptr::null_mut());
        }
    }
}
