use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size};

/// Safe top offset in logical points so the notch window sits fully below the
/// macOS menu bar / MacBook camera notch (~32-37 pt tall) on all displays.
pub const NOTCH_SAFE_TOP_OFFSET_LOGICAL: f64 = 38.0;

/// Represents the runtime state of the floating Dynamic Island / Notch window.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotchWindowState {
    pub is_visible: bool,
    pub width: u32,
    pub height: u32,
    pub is_expanded: bool,
}

impl Default for NotchWindowState {
    fn default() -> Self {
        Self {
            is_visible: false,
            width: 400,
            height: 60,
            is_expanded: false,
        }
    }
}

/// Computes `(x, y)` in logical points to horizontally center a notch window of
/// logical size `(width, height)` safely below the menu bar / camera notch.
pub fn compute_notch_logical_position(
    monitor_origin_x_px: i32,
    monitor_origin_y_px: i32,
    monitor_width_px: u32,
    scale_factor: f64,
    logical_width: u32,
) -> (f64, f64) {
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let origin_x = monitor_origin_x_px as f64 / scale;
    let origin_y = monitor_origin_y_px as f64 / scale;
    let screen_logical_w = monitor_width_px as f64 / scale;
    let x = origin_x + ((screen_logical_w - logical_width as f64) / 2.0).max(0.0);
    #[cfg(target_os = "macos")]
    let top_offset = NOTCH_SAFE_TOP_OFFSET_LOGICAL;
    #[cfg(not(target_os = "macos"))]
    let top_offset = 0.0;
    (x, origin_y + top_offset)
}

fn apply_notch_logical_geometry(window: &tauri::WebviewWindow, width: u32, height: u32) {
    let _ = window.set_size(Size::Logical(LogicalSize {
        width: width as f64,
        height: height as f64,
    }));
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let pos = monitor.position();
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let (x, y) = compute_notch_logical_position(pos.x, pos.y, size.width, scale, width);
        let _ = window.set_position(Position::Logical(LogicalPosition { x, y }));
    }
}

static NOTCH_STATE: LazyLock<Mutex<NotchWindowState>> =
    LazyLock::new(|| Mutex::new(NotchWindowState::default()));

/// Shows the dedicated floating Notch window, anchoring it symmetrically to the top of the primary display.
pub fn show_notch_window(app: &AppHandle) -> Result<bool, String> {
    let mut state = NOTCH_STATE.lock().map_err(|e| e.to_string())?;
    state.is_visible = true;
    let width = state.width;
    let height = state.height;
    let cloned = state.clone();
    drop(state);

    if let Some(window) = app.get_webview_window("notch") {
        apply_notch_logical_geometry(&window, width, height);

        crate::safety::overlay::exclude_window_from_capture(&window);
        let _ = window.set_always_on_top(true);
        let _ = window.show();
    }

    let _ = app.emit("notch-state-changed", &cloned);
    Ok(true)
}

/// Hides the dedicated floating Notch window.
pub fn hide_notch_window(app: &AppHandle) -> Result<bool, String> {
    let mut state = NOTCH_STATE.lock().map_err(|e| e.to_string())?;
    state.is_visible = false;
    let cloned = state.clone();
    drop(state);

    if let Some(window) = app.get_webview_window("notch") {
        let _ = window.hide();
    }

    let _ = app.emit("notch-state-changed", &cloned);
    Ok(true)
}

/// Toggles the visibility of the dedicated floating Notch window.
pub fn toggle_notch_window(app: &AppHandle) -> Result<bool, String> {
    let is_currently_visible = {
        if let Some(window) = app.get_webview_window("notch") {
            window.is_visible().unwrap_or(false)
        } else {
            let state = NOTCH_STATE.lock().map_err(|e| e.to_string())?;
            state.is_visible
        }
    };

    if is_currently_visible {
        hide_notch_window(app)
    } else {
        show_notch_window(app)
    }
}

/// Dynamically adjusts the size and re-anchors the notch window horizontally.
pub fn resize_notch_window(app: &AppHandle, width: u32, height: u32) -> Result<bool, String> {
    let mut state = NOTCH_STATE.lock().map_err(|e| e.to_string())?;
    state.width = width;
    state.height = height;
    state.is_expanded = height > 60;
    let cloned = state.clone();
    drop(state);

    if let Some(window) = app.get_webview_window("notch") {
        apply_notch_logical_geometry(&window, width, height);
    }

    let _ = app.emit("notch-state-changed", &cloned);
    Ok(true)
}

/// Returns the current runtime state of the notch window.
pub fn get_notch_window_state() -> Result<NotchWindowState, String> {
    let state = NOTCH_STATE.lock().map_err(|e| e.to_string())?;
    Ok(state.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_notch_state_defaults() {
        let default_state = NotchWindowState::default();
        assert!(!default_state.is_visible);
        assert_eq!(default_state.width, 400);
        assert_eq!(default_state.height, 60);
        assert!(!default_state.is_expanded);
    }

    #[test]
    fn test_notch_logical_position_centers_on_retina_below_camera_notch() {
        // 2560x1600 physical Retina at 2x -> 1280 logical width
        let (x, y) = compute_notch_logical_position(0, 0, 2560, 2.0, 400);
        assert!((x - 440.0).abs() < 0.01, "expected x=440, got {}", x);
        #[cfg(target_os = "macos")]
        assert!(y >= NOTCH_SAFE_TOP_OFFSET_LOGICAL);
    }
}
