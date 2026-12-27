use std::sync::{Mutex, OnceLock};
use serde::{Deserialize, Serialize};

pub mod linux;
pub mod windows;

/// Default maximum depth when walking the OS accessibility hierarchy.
pub const DEFAULT_MAX_DEPTH: usize = 6;
/// Hard upper bound for accessibility traversal depth.
pub const MAX_ALLOWED_DEPTH: usize = 12;
/// Default maximum number of elements returned per snapshot.
pub const DEFAULT_MAX_ELEMENTS: usize = 150;
/// Hard upper bound for elements returned per snapshot.
pub const MAX_ALLOWED_ELEMENTS: usize = 400;

const MAX_VALUE_CHARS: usize = 240;

/// Structured metadata for a single accessible UI element.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AXElementInfo {
    pub index: usize,
    pub role: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub value: Option<String>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub actions: Vec<String>,
    pub focused: bool,
}

/// Snapshot of the focused application's accessibility tree.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AXTreeSnapshot {
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub pid: Option<i32>,
    pub elements: Vec<AXElementInfo>,
    pub truncated: bool,
    pub platform: String,
    pub error: Option<String>,
}

/// Result of attempting to invoke a native accessibility action (e.g. `AXPress`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AXActionResult {
    pub success: bool,
    pub action: String,
    pub element_index: usize,
    pub message: String,
}

#[derive(Debug, Clone)]
pub(crate) struct StoredSnapshot {
    pub(crate) pid: Option<i32>,
    pub(crate) max_depth: usize,
    pub(crate) max_elements: usize,
    pub(crate) elements: Vec<AXElementInfo>,
}

static LAST_SNAPSHOT: OnceLock<Mutex<Option<StoredSnapshot>>> = OnceLock::new();

pub(crate) fn last_snapshot_lock() -> &'static Mutex<Option<StoredSnapshot>> {
    LAST_SNAPSHOT.get_or_init(|| Mutex::new(None))
}

pub(crate) fn store_snapshot(pid: Option<i32>, max_depth: usize, max_elements: usize, elements: Vec<AXElementInfo>) {
    let mut guard = last_snapshot_lock().lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(StoredSnapshot {
        pid,
        max_depth,
        max_elements,
        elements,
    });
}

/// Clamps traversal depth to `1..=MAX_ALLOWED_DEPTH`, defaulting to `DEFAULT_MAX_DEPTH`.
pub fn clamp_max_depth(max_depth: Option<usize>) -> usize {
    max_depth.unwrap_or(DEFAULT_MAX_DEPTH).clamp(1, MAX_ALLOWED_DEPTH)
}

/// Clamps element limit to `1..=MAX_ALLOWED_ELEMENTS`, defaulting to `DEFAULT_MAX_ELEMENTS`.
pub fn clamp_max_elements(max_elements: Option<usize>) -> usize {
    max_elements
        .unwrap_or(DEFAULT_MAX_ELEMENTS)
        .clamp(1, MAX_ALLOWED_ELEMENTS)
}

/// Normalizes an accessibility action name, defaulting empty input to `"AXPress"`.
pub fn normalize_action_name(action: &str) -> String {
    let trimmed = action.trim();
    if trimmed.is_empty() {
        "AXPress".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Truncates a string cleanly on a UTF-8 character boundary.
fn truncate_text(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// Cleans optional label text by trimming whitespace and dropping empty strings.
pub(crate) fn clean_opt_text(opt: Option<String>) -> Option<String> {
    opt.map(|s| s.trim().replace('\n', " ").replace('\r', ""))
        .filter(|s| !s.is_empty())
        .map(|s| truncate_text(&s, MAX_VALUE_CHARS))
}

/// Returns true if an accessibility role represents a password / secure text entry field
/// whose pixels must be redacted before any screenshot is sent or saved.
pub fn is_secure_field_role(role: &str) -> bool {
    let lower = role.trim().to_lowercase();
    lower == "axsecuretextfield"
        || lower == "password text"
        || lower == "password"
        || lower.contains("securetext")
}

/// Maximum depth for the dedicated secure-field-only scanner (independent of the
/// general 400-element tree snapshot cap).
pub const SECURE_FIELD_SCAN_MAX_DEPTH: usize = 40;
/// Maximum nodes visited by the dedicated secure-field-only scanner before
/// marking a window truncated/unverified.
pub const SECURE_FIELD_SCAN_MAX_NODES: usize = 15_000;

/// Logical-point rectangle in global desktop coordinates (top-left origin).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct WindowRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl WindowRect {
    pub fn is_valid(&self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
    }
}

/// Visible on-screen window entry ordered front-to-back (`z_order = 0` is topmost).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VisibleWindowInfo {
    pub window_id: u32,
    pub pid: i32,
    pub bundle_id: Option<String>,
    pub bounds: WindowRect,
    pub layer: i32,
    pub z_order: usize,
}

/// Result of the dedicated secure-field scan for a single visible window.
#[derive(Debug, Clone, PartialEq)]
pub struct SecureScanResult {
    pub secure_rects: Vec<WindowRect>,
    pub has_web_indicator: bool,
    pub visited_nodes: usize,
    pub truncated: bool,
}

/// Per-window masking decision. Unverified windows have their visible region
/// blacked out instead of leaking or dropping the entire screen capture.
#[derive(Debug, Clone, PartialEq)]
pub enum WindowMaskOutcome {
    Verified { secure_rects: Vec<WindowRect> },
    Unverified { reason: String },
}

/// Returns true if two rectangles agree within `tolerance` logical points on all edges.
pub fn rects_match(a: WindowRect, b: WindowRect, tolerance: f64) -> bool {
    (a.x - b.x).abs() <= tolerance
        && (a.y - b.y).abs() <= tolerance
        && (a.width - b.width).abs() <= tolerance
        && (a.height - b.height).abs() <= tolerance
}

/// Computes the bounding union of two valid rectangles.
pub fn compute_union_rect(a: WindowRect, b: WindowRect) -> WindowRect {
    let x0 = a.x.min(b.x);
    let y0 = a.y.min(b.y);
    let x1 = (a.x + a.width).max(b.x + b.width);
    let y1 = (a.y + a.height).max(b.y + b.height);
    WindowRect {
        x: x0,
        y: y0,
        width: (x1 - x0).max(0.0),
        height: (y1 - y0).max(0.0),
    }
}

/// Returns the intersection of two rectangles, if non-empty.
pub fn intersect_rects(a: WindowRect, b: WindowRect) -> Option<WindowRect> {
    let x0 = a.x.max(b.x);
    let y0 = a.y.max(b.y);
    let x1 = (a.x + a.width).min(b.x + b.width);
    let y1 = (a.y + a.height).min(b.y + b.height);
    if x1 > x0 && y1 > y0 {
        Some(WindowRect {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
        })
    } else {
        None
    }
}

/// Subtracts a single occluder rectangle `occ` from `target`, returning 0..=4
/// non-overlapping rectangles covering `target \ occ`.
fn subtract_rect(target: WindowRect, occ: WindowRect) -> Vec<WindowRect> {
    let Some(inter) = intersect_rects(target, occ) else {
        return vec![target];
    };
    let mut out = Vec::with_capacity(4);
    let tx1 = target.x + target.width;
    let ty1 = target.y + target.height;
    let ix0 = inter.x;
    let iy0 = inter.y;
    let ix1 = inter.x + inter.width;
    let iy1 = inter.y + inter.height;

    // Top strip
    if iy0 > target.y {
        out.push(WindowRect {
            x: target.x,
            y: target.y,
            width: target.width,
            height: iy0 - target.y,
        });
    }
    // Bottom strip
    if iy1 < ty1 {
        out.push(WindowRect {
            x: target.x,
            y: iy1,
            width: target.width,
            height: ty1 - iy1,
        });
    }
    // Left strip
    if ix0 > target.x {
        out.push(WindowRect {
            x: target.x,
            y: iy0,
            width: ix0 - target.x,
            height: iy1 - iy0,
        });
    }
    // Right strip
    if ix1 < tx1 {
        out.push(WindowRect {
            x: ix1,
            y: iy0,
            width: tx1 - ix1,
            height: iy1 - iy0,
        });
    }
    out
}

/// Subtracts all higher-z-order occluder rects from `target` to yield only its
/// visible uncovered sub-rectangles.
pub fn subtract_occluders(target: WindowRect, occluders: &[WindowRect]) -> Vec<WindowRect> {
    let mut pieces = vec![target];
    for &occ in occluders {
        if pieces.is_empty() {
            break;
        }
        let mut next = Vec::with_capacity(pieces.len());
        for p in pieces {
            next.extend(subtract_rect(p, occ));
        }
        pieces = next;
    }
    pieces
}

/// Evaluates whether a dedicated secure-field scan confirms a browser window's
/// password fields. Unconfirmed or truncated browser scans return `Unverified`
/// so the window's visible region is blacked out.
pub fn evaluate_browser_secure_scan(
    bundle_id: Option<&str>,
    scan: &SecureScanResult,
) -> WindowMaskOutcome {
    let bundle = bundle_id.unwrap_or("");
    if is_browser_bundle_id(bundle) {
        if scan.truncated {
            return WindowMaskOutcome::Unverified {
                reason: format!(
                    "Browser '{}' dedicated secure scan hit {} nodes (truncated)",
                    bundle, scan.visited_nodes
                ),
            };
        }
        if scan.visited_nodes == 0 || !scan.has_web_indicator {
            return WindowMaskOutcome::Unverified {
                reason: format!(
                    "Browser '{}' web AX content not exposed; masking window region",
                    bundle
                ),
            };
        }
    } else if scan.truncated {
        return WindowMaskOutcome::Unverified {
            reason: format!(
                "Window dedicated secure scan hit {} nodes (truncated)",
                scan.visited_nodes
            ),
        };
    }

    WindowMaskOutcome::Verified {
        secure_rects: scan.secure_rects.clone(),
    }
}

/// Minimal allowlist of non-zero-layer macOS system chrome bundles that do not
/// display user secrets or OTP codes. Explicitly excludes Notification Center
/// (`com.apple.notificationcenterui`) so OTP banners are blacked out.
pub const KNOWN_SAFE_SYSTEM_UI_BUNDLES: &[&str] = &[
    "com.apple.dock",
    "com.apple.systemuiserver",
    "com.apple.controlcenter",
    "com.apple.windowserver",
];

/// Returns true only for bundles in `KNOWN_SAFE_SYSTEM_UI_BUNDLES`.
pub fn is_known_safe_system_ui_bundle(bundle_id: Option<&str>) -> bool {
    let Some(raw) = bundle_id else {
        return false;
    };
    let lower = raw.trim().to_lowercase();
    KNOWN_SAFE_SYSTEM_UI_BUNDLES.contains(&lower.as_str())
}

/// Returns true when a visible window MUST be unconditionally blacked out
/// regardless of its AX scan result:
/// - any visible window belonging to a hard-blocked app (focused or background)
/// - any non-zero-layer floating window not in `KNOWN_SAFE_SYSTEM_UI_BUNDLES`
pub fn must_black_out_window(win: &VisibleWindowInfo) -> bool {
    if win
        .bundle_id
        .as_deref()
        .map(crate::safety::is_hard_blocked)
        .unwrap_or(false)
    {
        return true;
    }
    if win.layer != 0 && !is_known_safe_system_ui_bundle(win.bundle_id.as_deref()) {
        return true;
    }
    false
}

/// Computes the final global logical-point rectangles to black out across ALL visible
/// windows, accounting for z-order overlap, hard-blocked background apps, non-zero-layer
/// floating popups/notifications, unverified windows, and windows that moved or appeared
/// between the pre-capture AX scan and post-capture window snapshot.
pub fn compute_masks_for_visible_windows(
    pre_windows: &[VisibleWindowInfo],
    post_windows: &[VisibleWindowInfo],
    scans: &[(u32, WindowMaskOutcome)],
) -> Vec<WindowRect> {
    use std::collections::{HashMap, HashSet};

    let scan_map: HashMap<u32, &WindowMaskOutcome> =
        scans.iter().map(|(id, o)| (*id, o)).collect();
    let post_map: HashMap<u32, &VisibleWindowInfo> =
        post_windows.iter().map(|w| (w.window_id, w)).collect();
    let pre_ids: HashSet<u32> = pre_windows.iter().map(|w| w.window_id).collect();

    let mut masks = Vec::new();
    let mut higher_occluders: Vec<WindowRect> = Vec::new();

    for pre in pre_windows {
        if !pre.bounds.is_valid() {
            continue;
        }
        let moved_or_missing = match post_map.get(&pre.window_id) {
            Some(post) => !rects_match(pre.bounds, post.bounds, 0.5),
            None => true,
        };

        if moved_or_missing {
            let union = match post_map.get(&pre.window_id) {
                Some(post) if post.bounds.is_valid() => compute_union_rect(pre.bounds, post.bounds),
                _ => pre.bounds,
            };
            masks.extend(subtract_occluders(union, &higher_occluders));
            continue;
        }

        if must_black_out_window(pre) {
            masks.extend(subtract_occluders(pre.bounds, &higher_occluders));
            higher_occluders.push(pre.bounds);
            continue;
        }

        match scan_map.get(&pre.window_id) {
            Some(WindowMaskOutcome::Verified { secure_rects }) => {
                for &sr in secure_rects {
                    if let Some(clipped) = intersect_rects(sr, pre.bounds) {
                        masks.extend(subtract_occluders(clipped, &higher_occluders));
                    }
                }
            }
            Some(WindowMaskOutcome::Unverified { .. }) | None => {
                masks.extend(subtract_occluders(pre.bounds, &higher_occluders));
            }
        }

        higher_occluders.push(pre.bounds);
    }

    // Any window that appeared between the pre-capture AX scan and post-capture snapshot
    // was never scanned — black out its entire region!
    for post in post_windows {
        if !pre_ids.contains(&post.window_id) && post.bounds.is_valid() {
            masks.push(post.bounds);
        }
    }

    masks
}

/// Returns true if a bundle identifier belongs to an Electron-based desktop app
/// where `AXManualAccessibility = true` unlocks web content without VoiceOver.
pub fn is_electron_bundle_id(bundle_id: &str) -> bool {
    let lower = bundle_id.trim().to_lowercase();
    const ELECTRON_MARKERS: &[&str] = &[
        "com.microsoft.vscode",
        "com.tinyspeck.slackmacgap",
        "com.hnc.discord",
        "com.linear",
        "notion.id",
        "md.obsidian",
        "com.spotify.client",
        "com.todesktop.",
    ];
    ELECTRON_MARKERS.iter().any(|m| lower == *m || lower.starts_with(m))
}

/// Returns true if a bundle identifier belongs to a desktop web browser whose
/// web-content accessibility tree may be incomplete or disabled.
pub fn is_browser_bundle_id(bundle_id: &str) -> bool {
    let lower = bundle_id.trim().to_lowercase();
    const BROWSER_MARKERS: &[&str] = &[
        "com.google.chrome",
        "org.chromium.chromium",
        "com.apple.safari",
        "org.mozilla.firefox",
        "com.brave.browser",
        "com.microsoft.edgemac",
        "company.thebrowser.browser", // Arc
        "com.operasoftware.opera",
        "com.vivaldi.vivaldi",
        "app.zen-browser.zen",
        "org.webkit.nightly.webkit",
    ];
    BROWSER_MARKERS.iter().any(|m| lower == *m || lower.starts_with(&format!("{}.", m)))
}

/// Verifies whether a browser's accessibility snapshot exposes enough web-content
/// structure to trust that zero `AXSecureTextField` elements truly means no password
/// fields are visible. Fails closed when the tree is empty, truncated, or lacks any
/// web-area / form / link / heading nodes.
pub fn can_confirm_browser_secure_fields(snapshot: &AXTreeSnapshot) -> Result<(), String> {
    let bundle = snapshot.bundle_id.as_deref().unwrap_or("");
    if !is_browser_bundle_id(bundle) {
        return Ok(());
    }
    if snapshot.truncated {
        return Err(format!(
            "Browser '{}' accessibility tree is truncated; cannot confirm all secure fields are masked (frame dropped).",
            bundle
        ));
    }
    if snapshot.elements.is_empty() {
        return Err(format!(
            "Browser '{}' accessibility tree is empty; cannot confirm secure fields (frame dropped).",
            bundle
        ));
    }
    let has_web_indicator = snapshot.elements.iter().any(|el| {
        matches!(
            el.role.as_str(),
            "AXWebArea"
                | "AXSecureTextField"
                | "AXTextField"
                | "AXTextArea"
                | "AXLink"
                | "AXHeading"
                | "AXSearchField"
        )
    });
    if !has_web_indicator {
        return Err(format!(
            "Browser '{}' accessibility tree does not expose web content (enable web AX / VoiceOver support); cannot confirm secure fields (frame dropped).",
            bundle
        ));
    }
    Ok(())
}

/// Extracts logical bounding boxes `(x, y, width, height)` for all secure text fields
/// present in an `AXTreeSnapshot`. Fails closed if the snapshot reports an error or
/// if a browser's accessibility tree cannot confirm its secure fields.
pub fn extract_secure_field_rects(
    snapshot: &AXTreeSnapshot,
) -> Result<Vec<(f64, f64, f64, f64)>, String> {
    if let Some(ref err) = snapshot.error {
        return Err(format!(
            "Cannot determine secure field rects (fail closed): {}",
            err
        ));
    }
    can_confirm_browser_secure_fields(snapshot)?;
    let rects = snapshot
        .elements
        .iter()
        .filter(|el| is_secure_field_role(&el.role) && el.width > 0.0 && el.height > 0.0)
        .map(|el| (el.x, el.y, el.width, el.height))
        .collect();
    Ok(rects)
}

/// Queries the focused application's accessibility tree and returns logical-point
/// rectangles for all secure password fields. Returns `Err` if the tree cannot be read
/// so frame capture can drop the frame fail-closed.
pub fn get_secure_field_rects() -> Result<Vec<(f64, f64, f64, f64)>, String> {
    let snapshot = get_accessibility_tree(Some(MAX_ALLOWED_DEPTH), Some(MAX_ALLOWED_ELEMENTS));
    extract_secure_field_rects(&snapshot)
}

/// Returns true if an AX role represents an inherently interactive control.
pub fn is_interactive_role(role: &str) -> bool {
    matches!(
        role,
        "AXButton"
            | "AXTextField"
            | "AXTextArea"
            | "AXSecureTextField"
            | "AXComboBox"
            | "AXPopUpButton"
            | "AXMenuButton"
            | "AXMenuItem"
            | "AXMenuBarItem"
            | "AXLink"
            | "AXTab"
            | "AXTabGroup"
            | "AXRadioButton"
            | "AXCheckBox"
            | "AXSlider"
            | "AXIncrementor"
            | "AXSwitch"
            | "AXColorWell"
            | "AXDisclosureTriangle"
            | "AXSearchField"
            | "AXSegmentedControl"
            | "AXOutlineRow"
    )
}

/// Determines whether a discovered accessibility node should be kept in the snapshot.
pub fn is_meaningful_element(
    role: &str,
    title: &Option<String>,
    description: &Option<String>,
    value: &Option<String>,
    width: f64,
    height: f64,
    actions: &[String],
    focused: bool,
) -> bool {
    if !(width > 0.0 && height > 0.0) {
        return false;
    }

    let has_label = title.is_some() || description.is_some() || value.is_some();

    if is_interactive_role(role) {
        return true;
    }

    if matches!(role, "AXStaticText" | "AXHeading") && has_label {
        return true;
    }

    if matches!(role, "AXImage" | "AXCell" | "AXRow") && (has_label || !actions.is_empty()) {
        return true;
    }

    if focused && has_label {
        return true;
    }

    false
}

/// Enforces Aeio safety invariants before executing any native accessibility action.
pub fn check_action_safety() -> Result<(), String> {
    if crate::safety::kill_switch::is_halt_active() {
        return Err("Action refused: Emergency Kill Switch is currently active.".to_string());
    }
    crate::session::ensure_session_can_act()
}

/// Formats an `AXTreeSnapshot` into a compact, LLM-friendly indexed representation.
/// Example element line:
/// `[0] AXButton "Save" @(412,240 80x28) actions=[AXPress]`
pub fn format_ax_tree_compact(snapshot: &AXTreeSnapshot) -> String {
    let mut lines: Vec<String> = Vec::new();

    let app_label = if snapshot.app_name.trim().is_empty() {
        "Unknown"
    } else {
        snapshot.app_name.trim()
    };

    let mut header = format!("App: {}", app_label);
    if let Some(ref bundle_id) = snapshot.bundle_id {
        if !bundle_id.trim().is_empty() {
            header.push_str(&format!(" ({})", bundle_id.trim()));
        }
    }
    if let Some(pid) = snapshot.pid {
        header.push_str(&format!(" [pid={}]", pid));
    }
    header.push_str(&format!(" | {} elements", snapshot.elements.len()));
    if snapshot.truncated {
        header.push_str(" (truncated)");
    }
    lines.push(header);

    if let Some(ref err) = snapshot.error {
        lines.push(format!("Error: {}", err));
        return lines.join("\n");
    }

    if snapshot.elements.is_empty() {
        lines.push("(no accessible elements found)".to_string());
        return lines.join("\n");
    }

    for el in &snapshot.elements {
        let mut parts: Vec<String> = Vec::new();
        parts.push(format!("[{}] {}", el.index, el.role));

        let primary_label = el
            .title
            .as_deref()
            .filter(|s| !s.is_empty())
            .or_else(|| el.description.as_deref().filter(|s| !s.is_empty()))
            .or_else(|| el.value.as_deref().filter(|s| !s.is_empty()));

        if let Some(label) = primary_label {
            let escaped = label.replace('"', "\\\"");
            parts.push(format!("\"{}\"", escaped));
        }

        if let Some(ref val) = el.value {
            if !val.is_empty() && primary_label != Some(val.as_str()) {
                let escaped = val.replace('"', "\\\"");
                parts.push(format!("val=\"{}\"", escaped));
            }
        }

        parts.push(format!(
            "@({:.0},{:.0} {:.0}x{:.0})",
            el.x, el.y, el.width, el.height
        ));

        if el.focused {
            parts.push("[focused]".to_string());
        }

        if !el.actions.is_empty() {
            parts.push(format!("actions=[{}]", el.actions.join(",")));
        }

        lines.push(parts.join(" "));
    }

    if snapshot.truncated {
        lines.push(format!(
            "... (truncated at {} elements)",
            snapshot.elements.len()
        ));
    }

    lines.join("\n")
}

/// Captures a bounded accessibility tree snapshot of the currently focused application.
pub fn get_accessibility_tree(
    max_depth: Option<usize>,
    max_elements: Option<usize>,
) -> AXTreeSnapshot {
    let depth_limit = clamp_max_depth(max_depth);
    let element_limit = clamp_max_elements(max_elements);

    #[cfg(target_os = "macos")]
    {
        macos::capture_tree(depth_limit, element_limit)
    }

    #[cfg(target_os = "windows")]
    {
        windows::capture_tree(depth_limit, element_limit)
    }

    #[cfg(target_os = "linux")]
    {
        linux::capture_tree(depth_limit, element_limit)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        store_snapshot(None, depth_limit, element_limit, Vec::new());
        AXTreeSnapshot {
            app_name: String::new(),
            bundle_id: None,
            pid: None,
            elements: Vec::new(),
            truncated: false,
            platform: std::env::consts::OS.to_string(),
            error: Some(
                "Native accessibility tree inspection is not implemented on this platform; use visual grounding."
                    .to_string(),
            ),
        }
    }
}

/// Executes a native accessibility action (e.g. `AXPress`, `AXRaise`, `AXConfirm`, `AXShowMenu`)
/// against the indexed element from the latest snapshot without moving the physical cursor or stealing focus.
pub fn perform_accessibility_action(element_index: usize, action_name: &str) -> AXActionResult {
    let action = normalize_action_name(action_name);

    if let Err(err) = check_action_safety() {
        return AXActionResult {
            success: false,
            action,
            element_index,
            message: err,
        };
    }

    #[cfg(target_os = "macos")]
    {
        macos::perform_action(element_index, &action)
    }

    #[cfg(target_os = "windows")]
    {
        windows::perform_windows_uia_action(element_index, &action)
    }

    #[cfg(target_os = "linux")]
    {
        linux::perform_linux_atspi_action(element_index, &action)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        AXActionResult {
            success: false,
            action,
            element_index,
            message: "Native accessibility actions are not implemented on this platform; use visual grounding."
                .to_string(),
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::collections::HashMap;
    use std::ffi::{c_char, c_void, CStr, CString};

    type CFTypeRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFTypeID = usize;
    type CFIndex = isize;
    type CFStringEncoding = u32;
    type AXUIElementRef = *const c_void;
    type AXValueRef = *const c_void;
    type AXValueType = u32;
    type AXError = i32;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;
    const K_CF_NUMBER_SINT64_TYPE: isize = 4;
    const K_CF_NUMBER_FLOAT64_TYPE: isize = 6;
    const K_AX_VALUE_TYPE_CG_POINT: AXValueType = 1;
    const K_AX_VALUE_TYPE_CG_SIZE: AXValueType = 2;
    const K_AX_ERROR_SUCCESS: AXError = 0;

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFRelease(cf: CFTypeRef);
        fn CFGetTypeID(cf: CFTypeRef) -> CFTypeID;
        fn CFEqual(cf1: CFTypeRef, cf2: CFTypeRef) -> u8;
        fn CFHash(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> CFTypeID;
        fn CFStringCreateWithCString(
            alloc: CFAllocatorRef,
            c_str: *const c_char,
            encoding: CFStringEncoding,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> CFIndex;
        fn CFStringGetMaximumSizeForEncoding(
            length: CFIndex,
            encoding: CFStringEncoding,
        ) -> CFIndex;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: CFIndex,
            encoding: CFStringEncoding,
        ) -> u8;
        fn CFArrayGetTypeID() -> CFTypeID;
        fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> CFTypeRef;
        fn CFBooleanGetTypeID() -> CFTypeID;
        fn CFBooleanGetValue(boolean: CFTypeRef) -> u8;
        fn CFDictionaryGetTypeID() -> CFTypeID;
        fn CFDictionaryGetValue(the_dict: CFTypeRef, key: CFTypeRef) -> CFTypeRef;
        fn CFNumberGetTypeID() -> CFTypeID;
        fn CFNumberIsFloatType(number: CFTypeRef) -> u8;
        fn CFNumberGetValue(number: CFTypeRef, the_type: isize, value_ptr: *mut c_void) -> u8;
        static kCFBooleanTrue: CFTypeRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CFArrayRef;
        fn CGRectMakeWithDictionaryRepresentation(
            dict: CFTypeRef,
            rect: *mut CGRect,
        ) -> bool;
    }

    #[repr(C)]
    #[derive(Copy, Clone, Default)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
    const K_CG_NULL_WINDOW_ID: u32 = 0;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> AXError;
        fn AXUIElementSetMessagingTimeout(
            element: AXUIElementRef,
            timeout_in_seconds: f32,
        ) -> AXError;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> AXError;
        fn AXUIElementCopyActionNames(
            element: AXUIElementRef,
            names: *mut CFArrayRef,
        ) -> AXError;
        fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> AXError;
        fn AXValueGetTypeID() -> CFTypeID;
        fn AXValueGetValue(
            value: AXValueRef,
            value_type: AXValueType,
            value_ptr: *mut c_void,
        ) -> u8;
    }

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    /// RAII guard for owned CoreFoundation references (`CFRelease` on drop).
    struct CFRef(CFTypeRef);

    impl CFRef {
        /// Takes ownership of a `+1` retained CoreFoundation object returned by Create/Copy APIs.
        unsafe fn from_owned(ptr: CFTypeRef) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                Some(Self(ptr))
            }
        }

        /// Retains a borrowed CoreFoundation object (Get rule).
        unsafe fn retain(ptr: CFTypeRef) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                CFRetain(ptr);
                Some(Self(ptr))
            }
        }

        fn as_ptr(&self) -> CFTypeRef {
            self.0
        }
    }

    impl Drop for CFRef {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    /// Pre-allocated attribute name `CFStringRef`s reused across the traversal.
    struct AttrKeys {
        focused_app: CFRef,
        focused_window: CFRef,
        children: CFRef,
        role: CFRef,
        title: CFRef,
        description: CFRef,
        value: CFRef,
        position: CFRef,
        size: CFRef,
        focused: CFRef,
    }

    impl AttrKeys {
        fn new() -> Option<Self> {
            Some(Self {
                focused_app: cf_string("AXFocusedApplication")?,
                focused_window: cf_string("AXFocusedWindow")?,
                children: cf_string("AXChildren")?,
                role: cf_string("AXRole")?,
                title: cf_string("AXTitle")?,
                description: cf_string("AXDescription")?,
                value: cf_string("AXValue")?,
                position: cf_string("AXPosition")?,
                size: cf_string("AXSize")?,
                focused: cf_string("AXFocused")?,
            })
        }
    }

    fn cf_string(s: &str) -> Option<CFRef> {
        let cstr = CString::new(s).ok()?;
        unsafe {
            let ptr = CFStringCreateWithCString(
                std::ptr::null(),
                cstr.as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            );
            CFRef::from_owned(ptr)
        }
    }

    unsafe fn cf_string_to_rust(ptr: CFTypeRef) -> Option<String> {
        if ptr.is_null() || CFGetTypeID(ptr) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(ptr);
        if len <= 0 {
            return Some(String::new());
        }
        let max_bytes = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8);
        if max_bytes <= 0 {
            return None;
        }
        let mut buf = vec![0u8; (max_bytes as usize).saturating_add(1)];
        let ok = CFStringGetCString(
            ptr,
            buf.as_mut_ptr() as *mut c_char,
            buf.len() as CFIndex,
            K_CF_STRING_ENCODING_UTF8,
        );
        if ok == 0 {
            return None;
        }
        let cstr = CStr::from_ptr(buf.as_ptr() as *const c_char);
        Some(cstr.to_string_lossy().into_owned())
    }

    unsafe fn cf_value_to_string(ptr: CFTypeRef) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        let type_id = CFGetTypeID(ptr);
        if type_id == CFStringGetTypeID() {
            return cf_string_to_rust(ptr);
        }
        if type_id == CFBooleanGetTypeID() {
            return Some(if CFBooleanGetValue(ptr) != 0 {
                "true".to_string()
            } else {
                "false".to_string()
            });
        }
        if type_id == CFNumberGetTypeID() {
            if CFNumberIsFloatType(ptr) != 0 {
                let mut val: f64 = 0.0;
                if CFNumberGetValue(
                    ptr,
                    K_CF_NUMBER_FLOAT64_TYPE,
                    &mut val as *mut f64 as *mut c_void,
                ) != 0
                {
                    if val.fract().abs() < 1e-6 {
                        return Some(format!("{:.0}", val));
                    }
                    return Some(format!("{:.2}", val));
                }
            } else {
                let mut val: i64 = 0;
                if CFNumberGetValue(
                    ptr,
                    K_CF_NUMBER_SINT64_TYPE,
                    &mut val as *mut i64 as *mut c_void,
                ) != 0
                {
                    return Some(val.to_string());
                }
            }
        }
        None
    }

    unsafe fn copy_attr(element: AXUIElementRef, key: &CFRef) -> Option<CFRef> {
        let mut out: CFTypeRef = std::ptr::null();
        let err = AXUIElementCopyAttributeValue(element, key.as_ptr(), &mut out);
        if err != K_AX_ERROR_SUCCESS {
            return None;
        }
        CFRef::from_owned(out)
    }

    unsafe fn get_bool_attr(element: AXUIElementRef, key: &CFRef) -> bool {
        let Some(val) = copy_attr(element, key) else {
            return false;
        };
        if CFGetTypeID(val.as_ptr()) == CFBooleanGetTypeID() {
            CFBooleanGetValue(val.as_ptr()) != 0
        } else {
            false
        }
    }

    unsafe fn get_point_attr(element: AXUIElementRef, key: &CFRef) -> Option<CGPoint> {
        let val = copy_attr(element, key)?;
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut pt = CGPoint::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CG_POINT,
            &mut pt as *mut CGPoint as *mut c_void,
        ) != 0
        {
            Some(pt)
        } else {
            None
        }
    }

    unsafe fn get_size_attr(element: AXUIElementRef, key: &CFRef) -> Option<CGSize> {
        let val = copy_attr(element, key)?;
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut sz = CGSize::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CG_SIZE,
            &mut sz as *mut CGSize as *mut c_void,
        ) != 0
        {
            Some(sz)
        } else {
            None
        }
    }

    unsafe fn copy_actions(element: AXUIElementRef) -> Vec<String> {
        let mut names_ref: CFArrayRef = std::ptr::null();
        let err = AXUIElementCopyActionNames(element, &mut names_ref);
        if err != K_AX_ERROR_SUCCESS {
            return Vec::new();
        }
        let Some(arr) = CFRef::from_owned(names_ref) else {
            return Vec::new();
        };
        if CFGetTypeID(arr.as_ptr()) != CFArrayGetTypeID() {
            return Vec::new();
        }
        let count = CFArrayGetCount(arr.as_ptr());
        let mut actions = Vec::with_capacity(count.max(0) as usize);
        for i in 0..count {
            let item = CFArrayGetValueAtIndex(arr.as_ptr(), i);
            if let Some(name) = cf_string_to_rust(item) {
                if !name.is_empty() {
                    actions.push(name);
                }
            }
        }
        actions
    }

    unsafe fn copy_children(element: AXUIElementRef, key: &CFRef) -> Vec<CFRef> {
        let Some(val) = copy_attr(element, key) else {
            return Vec::new();
        };
        if CFGetTypeID(val.as_ptr()) != CFArrayGetTypeID() {
            return Vec::new();
        }
        let count = CFArrayGetCount(val.as_ptr());
        let mut children = Vec::with_capacity(count.max(0) as usize);
        for i in 0..count {
            let item = CFArrayGetValueAtIndex(val.as_ptr(), i);
            if let Some(retained) = CFRef::retain(item) {
                children.push(retained);
            }
        }
        children
    }

    unsafe fn lookup_app_bundle_and_name(pid: i32) -> (Option<String>, Option<String>) {
        let pool = objc_autoreleasePoolPush();
        let result = (|| -> (Option<String>, Option<String>) {
            let cls = objc_getClass(b"NSRunningApplication\0".as_ptr() as *const c_char);
            if cls.is_null() {
                return (None, None);
            }
            let sel_running = sel_registerName(
                b"runningApplicationWithProcessIdentifier:\0".as_ptr() as *const c_char,
            );
            let sel_bundle = sel_registerName(b"bundleIdentifier\0".as_ptr() as *const c_char);
            let sel_name = sel_registerName(b"localizedName\0".as_ptr() as *const c_char);

            let msg_with_pid: extern "C" fn(*mut c_void, *mut c_void, i32) -> *mut c_void =
                std::mem::transmute(objc_msgSend as *const c_void);
            let msg_no_args: extern "C" fn(*mut c_void, *mut c_void) -> CFTypeRef =
                std::mem::transmute(objc_msgSend as *const c_void);

            let running_app = msg_with_pid(cls, sel_running, pid);
            if running_app.is_null() {
                return (None, None);
            }

            let bundle_id = cf_string_to_rust(msg_no_args(running_app, sel_bundle))
                .filter(|s| !s.trim().is_empty());
            let app_name = cf_string_to_rust(msg_no_args(running_app, sel_name))
                .filter(|s| !s.trim().is_empty());
            (bundle_id, app_name)
        })();
        objc_autoreleasePoolPop(pool);
        result
    }

    /// Tracks visited `AXUIElementRef`s via `CFHash` buckets + `CFEqual` to avoid cycles/duplicates.
    struct VisitedSet {
        buckets: HashMap<usize, Vec<CFRef>>,
    }

    impl VisitedSet {
        fn new() -> Self {
            Self {
                buckets: HashMap::new(),
            }
        }

        unsafe fn insert(&mut self, elem: &CFRef) -> bool {
            let hash = CFHash(elem.as_ptr());
            let bucket = self.buckets.entry(hash).or_default();
            for existing in bucket.iter() {
                if CFEqual(existing.as_ptr(), elem.as_ptr()) != 0 {
                    return false;
                }
            }
            if let Some(retained) = CFRef::retain(elem.as_ptr()) {
                bucket.push(retained);
            }
            true
        }
    }

    struct WalkContext<'a> {
        keys: &'a AttrKeys,
        max_depth: usize,
        max_elements: usize,
        visited: VisitedSet,
        elements: Vec<AXElementInfo>,
        truncated: bool,
        match_target: Option<&'a AXElementInfo>,
        matched_element: Option<CFRef>,
        best_fallback: Option<(f64, CFRef)>,
    }

    unsafe fn inspect_element_info(
        elem: AXUIElementRef,
        keys: &AttrKeys,
        index: usize,
    ) -> Option<AXElementInfo> {
        let role = copy_attr(elem, &keys.role)
            .and_then(|r| cf_string_to_rust(r.as_ptr()))
            .filter(|r| !r.is_empty())?;

        let title = clean_opt_text(copy_attr(elem, &keys.title).and_then(|v| cf_string_to_rust(v.as_ptr())));
        let description = clean_opt_text(
            copy_attr(elem, &keys.description).and_then(|v| cf_string_to_rust(v.as_ptr())),
        );
        // Never expose password contents from secure text fields.
        let value = if role == "AXSecureTextField" {
            None
        } else {
            clean_opt_text(copy_attr(elem, &keys.value).and_then(|v| cf_value_to_string(v.as_ptr())))
        };

        let pt = get_point_attr(elem, &keys.position).unwrap_or_default();
        let sz = get_size_attr(elem, &keys.size).unwrap_or_default();
        let actions = copy_actions(elem);
        let focused = get_bool_attr(elem, &keys.focused);

        if !is_meaningful_element(
            &role,
            &title,
            &description,
            &value,
            sz.width,
            sz.height,
            &actions,
            focused,
        ) {
            return None;
        }

        Some(AXElementInfo {
            index,
            role,
            title,
            description,
            value,
            x: pt.x,
            y: pt.y,
            width: sz.width,
            height: sz.height,
            actions,
            focused,
        })
    }

    fn bounds_distance(a: &AXElementInfo, b: &AXElementInfo) -> f64 {
        (a.x - b.x).abs() + (a.y - b.y).abs() + (a.width - b.width).abs() + (a.height - b.height).abs()
    }

    unsafe fn walk(ctx: &mut WalkContext<'_>, elem: &CFRef, depth: usize, is_app_root: bool) {
        if ctx.truncated || ctx.matched_element.is_some() {
            return;
        }
        if !ctx.visited.insert(elem) {
            return;
        }

        if !is_app_root {
            if let Some(info) = inspect_element_info(elem.as_ptr(), ctx.keys, ctx.elements.len()) {
                if let Some(target) = ctx.match_target {
                    let same_role = info.role == target.role;
                    let same_title = info.title == target.title;
                    let same_desc = info.description == target.description;
                    let dist = bounds_distance(&info, target);

                    if same_role && same_title && same_desc && dist <= 2.0 {
                        if info.index == target.index {
                            ctx.matched_element = CFRef::retain(elem.as_ptr());
                            ctx.elements.push(info);
                            return;
                        }
                        let should_replace = ctx
                            .best_fallback
                            .as_ref()
                            .map(|(best_d, _)| dist < *best_d)
                            .unwrap_or(true);
                        if should_replace {
                            if let Some(r) = CFRef::retain(elem.as_ptr()) {
                                ctx.best_fallback = Some((dist, r));
                            }
                        }
                    } else if same_role && same_title && same_desc && dist <= 6.0 {
                        let score = dist;
                        let should_replace = ctx
                            .best_fallback
                            .as_ref()
                            .map(|(best_d, _)| score < *best_d)
                            .unwrap_or(true);
                        if should_replace {
                            if let Some(r) = CFRef::retain(elem.as_ptr()) {
                                ctx.best_fallback = Some((score, r));
                            }
                        }
                    }
                }

                if ctx.elements.len() >= ctx.max_elements {
                    ctx.truncated = true;
                    return;
                }
                ctx.elements.push(info);
            }
        }

        if depth >= ctx.max_depth {
            return;
        }

        // At the application root, inspect the focused window first so active UI controls
        // are prioritized ahead of the global menu bar.
        if is_app_root {
            if let Some(focused_win) = copy_attr(elem.as_ptr(), &ctx.keys.focused_window) {
                walk(ctx, &focused_win, depth + 1, false);
                if ctx.truncated || ctx.matched_element.is_some() {
                    return;
                }
            }
        }

        let children = copy_children(elem.as_ptr(), &ctx.keys.children);
        for child in &children {
            walk(ctx, child, depth + 1, false);
            if ctx.truncated || ctx.matched_element.is_some() {
                return;
            }
        }
    }

    fn ax_error_description(err: AXError) -> &'static str {
        match err {
            0 => "kAXErrorSuccess",
            -25200 => "kAXErrorFailure",
            -25201 => "kAXErrorIllegalArgument",
            -25202 => "kAXErrorInvalidUIElement",
            -25203 => "kAXErrorInvalidUIElementObserver",
            -25204 => "kAXErrorCannotComplete",
            -25205 => "kAXErrorAttributeUnsupported",
            -25206 => "kAXErrorActionUnsupported",
            -25207 => "kAXErrorNotificationUnsupported",
            -25208 => "kAXErrorNotImplemented",
            -25211 => "kAXErrorAPIDisabled",
            -25212 => "kAXErrorNoValue",
            _ => "AXError",
        }
    }

    pub fn capture_tree(max_depth: usize, max_elements: usize) -> AXTreeSnapshot {
        unsafe {
            if !AXIsProcessTrusted() {
                store_snapshot(None, max_depth, max_elements, Vec::new());
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Accessibility permission not granted".to_string()),
                };
            }

            let Some(keys) = AttrKeys::new() else {
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Failed to allocate CoreFoundation attribute keys".to_string()),
                };
            };

            let Some(system_wide) = CFRef::from_owned(AXUIElementCreateSystemWide()) else {
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Failed to create system-wide AXUIElement".to_string()),
                };
            };
            AXUIElementSetMessagingTimeout(system_wide.as_ptr(), 0.5);

            let Some(focused_app) = copy_attr(system_wide.as_ptr(), &keys.focused_app) else {
                store_snapshot(None, max_depth, max_elements, Vec::new());
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("No focused application found".to_string()),
                };
            };
            AXUIElementSetMessagingTimeout(focused_app.as_ptr(), 0.5);

            let mut pid: i32 = 0;
            let pid_opt = if AXUIElementGetPid(focused_app.as_ptr(), &mut pid) == K_AX_ERROR_SUCCESS
                && pid > 0
            {
                Some(pid)
            } else {
                None
            };

            let (bundle_id, ns_app_name) = pid_opt
                .map(|p| lookup_app_bundle_and_name(p))
                .unwrap_or((None, None));

            let app_name = copy_attr(focused_app.as_ptr(), &keys.title)
                .and_then(|t| cf_string_to_rust(t.as_ptr()))
                .filter(|s| !s.trim().is_empty())
                .or(ns_app_name)
                .unwrap_or_else(|| "Unknown".to_string());

            let mut ctx = WalkContext {
                keys: &keys,
                max_depth,
                max_elements,
                visited: VisitedSet::new(),
                elements: Vec::new(),
                truncated: false,
                match_target: None,
                matched_element: None,
                best_fallback: None,
            };

            walk(&mut ctx, &focused_app, 0, true);

            let elements = ctx.elements;
            let truncated = ctx.truncated;
            store_snapshot(pid_opt, max_depth, max_elements, elements.clone());

            AXTreeSnapshot {
                app_name,
                bundle_id,
                pid: pid_opt,
                elements,
                truncated,
                platform: "macos".to_string(),
                error: None,
            }
        }
    }

    pub fn perform_action(element_index: usize, action_name: &str) -> AXActionResult {
        unsafe {
            if !AXIsProcessTrusted() {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Accessibility permission not granted".to_string(),
                };
            }

            let stored = {
                let guard = last_snapshot_lock().lock().unwrap_or_else(|e| e.into_inner());
                guard.clone()
            };

            let Some(snapshot) = stored else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "No accessibility tree snapshot cached; call get_accessibility_tree first."
                        .to_string(),
                };
            };

            let Some(target) = snapshot.elements.iter().find(|e| e.index == element_index) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Element index {} is out of range ({} elements in latest snapshot).",
                        element_index,
                        snapshot.elements.len()
                    ),
                };
            };

            let Some(pid) = snapshot.pid else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Latest accessibility snapshot has no application PID.".to_string(),
                };
            };

            let Some(keys) = AttrKeys::new() else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Failed to allocate CoreFoundation attribute keys.".to_string(),
                };
            };

            let Some(app_elem) = CFRef::from_owned(AXUIElementCreateApplication(pid)) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!("Failed to create AXUIElement for pid {}.", pid),
                };
            };
            AXUIElementSetMessagingTimeout(app_elem.as_ptr(), 0.5);

            let mut ctx = WalkContext {
                keys: &keys,
                max_depth: snapshot.max_depth,
                max_elements: snapshot.max_elements,
                visited: VisitedSet::new(),
                elements: Vec::new(),
                truncated: false,
                match_target: Some(target),
                matched_element: None,
                best_fallback: None,
            };

            walk(&mut ctx, &app_elem, 0, true);

            let target_ref = ctx
                .matched_element
                .or_else(|| ctx.best_fallback.map(|(_, r)| r));

            let Some(el_ref) = target_ref else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Could not re-locate element [{}] {} {:?} in pid {}. The UI may have changed.",
                        element_index, target.role, target.title, pid
                    ),
                };
            };

            let supported = copy_actions(el_ref.as_ptr());
            if !supported.is_empty() && !supported.iter().any(|a| a == action_name) {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Action '{}' is not supported by [{}] {}. Supported actions: [{}]",
                        action_name,
                        element_index,
                        target.role,
                        supported.join(", ")
                    ),
                };
            }

            let Some(cf_action) = cf_string(action_name) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!("Invalid action name '{}'.", action_name),
                };
            };

            // Mark agent input before executing so the human-override monitor does not self-trigger.
            crate::session::mark_agent_input_event();
            let err = AXUIElementPerformAction(el_ref.as_ptr(), cf_action.as_ptr());

            if err == K_AX_ERROR_SUCCESS {
                AXActionResult {
                    success: true,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Performed '{}' on [{}] {} {}",
                        action_name,
                        element_index,
                        target.role,
                        target
                            .title
                            .as_deref()
                            .map(|t| format!("\"{}\"", t))
                            .unwrap_or_default()
                    )
                    .trim()
                    .to_string(),
                }
            } else {
                AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "AXUIElementPerformAction('{}') failed with {} ({}).",
                        action_name,
                        ax_error_description(err),
                        err
                    ),
                }
            }
        }
    }

    unsafe fn dict_i32(dict: CFTypeRef, key: &CFRef) -> Option<i32> {
        let val = CFDictionaryGetValue(dict, key.as_ptr());
        if val.is_null() || CFGetTypeID(val) != CFNumberGetTypeID() {
            return None;
        }
        let mut out: i64 = 0;
        if CFNumberGetValue(val, K_CF_NUMBER_SINT64_TYPE, &mut out as *mut i64 as *mut c_void)
            != 0
        {
            i32::try_from(out).ok()
        } else {
            None
        }
    }

    unsafe fn dict_f64(dict: CFTypeRef, key: &CFRef) -> Option<f64> {
        let val = CFDictionaryGetValue(dict, key.as_ptr());
        if val.is_null() || CFGetTypeID(val) != CFNumberGetTypeID() {
            return None;
        }
        let mut out: f64 = 0.0;
        if CFNumberGetValue(val, K_CF_NUMBER_FLOAT64_TYPE, &mut out as *mut f64 as *mut c_void)
            != 0
        {
            Some(out)
        } else {
            None
        }
    }

    /// Enumerates visible normal-layer on-screen windows in front-to-back z-order
    /// (`z_order = 0` is topmost).
    pub fn list_visible_windows() -> Result<Vec<VisibleWindowInfo>, String> {
        unsafe {
            let list_ptr = CGWindowListCopyWindowInfo(
                K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY
                    | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
                K_CG_NULL_WINDOW_ID,
            );
            let Some(list) = CFRef::from_owned(list_ptr) else {
                return Err("CGWindowListCopyWindowInfo returned null".to_string());
            };
            let k_num = cf_string("kCGWindowNumber")
                .ok_or_else(|| "Failed to allocate kCGWindowNumber".to_string())?;
            let k_pid = cf_string("kCGWindowOwnerPID")
                .ok_or_else(|| "Failed to allocate kCGWindowOwnerPID".to_string())?;
            let k_layer = cf_string("kCGWindowLayer")
                .ok_or_else(|| "Failed to allocate kCGWindowLayer".to_string())?;
            let k_alpha = cf_string("kCGWindowAlpha")
                .ok_or_else(|| "Failed to allocate kCGWindowAlpha".to_string())?;
            let k_bounds = cf_string("kCGWindowBounds")
                .ok_or_else(|| "Failed to allocate kCGWindowBounds".to_string())?;

            let self_pid = std::process::id() as i32;
            let mut bundle_cache: HashMap<i32, Option<String>> = HashMap::new();
            let mut result = Vec::new();
            let count = CFArrayGetCount(list.as_ptr());

            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(list.as_ptr(), i);
                if dict.is_null() || CFGetTypeID(dict) != CFDictionaryGetTypeID() {
                    continue;
                }
                let layer = dict_i32(dict, &k_layer).unwrap_or(-1);
                // Include normal windows (0) and non-zero floating/overlay layers (> 0)
                // so floating password panels and OTP notifications are masked unless known-safe.
                if layer < 0 {
                    continue;
                }
                let alpha = dict_f64(dict, &k_alpha).unwrap_or(1.0);
                if alpha <= 0.01 {
                    continue;
                }
                let Some(win_id_i32) = dict_i32(dict, &k_num) else {
                    continue;
                };
                let Some(pid) = dict_i32(dict, &k_pid) else {
                    continue;
                };
                // Skip Aeio's own windows (already excluded from capture via NSWindowSharingNone)
                // so they are never treated as unverified overlays masking the screen behind them.
                if pid == self_pid {
                    continue;
                }
                let bounds_dict = CFDictionaryGetValue(dict, k_bounds.as_ptr());
                if bounds_dict.is_null() || CFGetTypeID(bounds_dict) != CFDictionaryGetTypeID() {
                    continue;
                }
                let mut rect = CGRect::default();
                if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut rect) {
                    continue;
                }
                let bounds = WindowRect {
                    x: rect.origin.x,
                    y: rect.origin.y,
                    width: rect.size.width,
                    height: rect.size.height,
                };
                if !bounds.is_valid() {
                    continue;
                }
                let bundle_id = bundle_cache
                    .entry(pid)
                    .or_insert_with(|| lookup_app_bundle_and_name(pid).0)
                    .clone();
                let z_order = result.len();
                result.push(VisibleWindowInfo {
                    window_id: win_id_i32 as u32,
                    pid,
                    bundle_id,
                    bounds,
                    layer,
                    z_order,
                });
            }

            Ok(result)
        }
    }

    /// Requests web-content accessibility exposure without VoiceOver on Chromium,
    /// Safari/WebKit, Firefox, and Electron apps (`AXEnhancedUserInterface` /
    /// `AXManualAccessibility`). Safe best-effort: failures simply leave the window
    /// unconfirmed so its visible region is masked.
    unsafe fn try_enable_web_accessibility(app_elem: AXUIElementRef, bundle_id: Option<&str>) {
        let Some(bundle) = bundle_id else {
            return;
        };
        if is_electron_bundle_id(bundle) {
            if let Some(attr) = cf_string("AXManualAccessibility") {
                let _ = AXUIElementSetAttributeValue(app_elem, attr.as_ptr(), kCFBooleanTrue);
            }
        }
        if is_browser_bundle_id(bundle) {
            if let Some(attr) = cf_string("AXEnhancedUserInterface") {
                let _ = AXUIElementSetAttributeValue(app_elem, attr.as_ptr(), kCFBooleanTrue);
            }
        }
    }

    /// Lightweight recursive walker that ONLY inspects roles/bounds for secure fields
    /// and web-content indicators, avoiding the general 400-element snapshot cap.
    unsafe fn walk_secure_only(
        keys: &AttrKeys,
        elem: &CFRef,
        visited: &mut VisitedSet,
        depth: usize,
        scan: &mut SecureScanResult,
    ) {
        if scan.visited_nodes >= SECURE_FIELD_SCAN_MAX_NODES {
            scan.truncated = true;
            return;
        }
        if !visited.insert(elem) {
            return;
        }
        scan.visited_nodes += 1;

        let role = copy_attr(elem.as_ptr(), &keys.role)
            .and_then(|r| cf_string_to_rust(r.as_ptr()))
            .unwrap_or_default();

        if matches!(
            role.as_str(),
            "AXWebArea"
                | "AXSecureTextField"
                | "AXTextField"
                | "AXTextArea"
                | "AXLink"
                | "AXHeading"
                | "AXSearchField"
        ) {
            scan.has_web_indicator = true;
        }

        if is_secure_field_role(&role) {
            if let (Some(pt), Some(sz)) = (
                get_point_attr(elem.as_ptr(), &keys.position),
                get_size_attr(elem.as_ptr(), &keys.size),
            ) {
                let rect = WindowRect {
                    x: pt.x,
                    y: pt.y,
                    width: sz.width,
                    height: sz.height,
                };
                if rect.is_valid() {
                    scan.secure_rects.push(rect);
                }
            }
        }

        if depth >= SECURE_FIELD_SCAN_MAX_DEPTH {
            return;
        }

        let children = copy_children(elem.as_ptr(), &keys.children);
        for child in &children {
            walk_secure_only(keys, child, visited, depth + 1, scan);
            if scan.truncated {
                return;
            }
        }
    }

    /// Scans every visible window's owning PID for secure text fields, matching
    /// windows by bounds when multiple windows share a PID. Unverified windows are
    /// reported as `WindowMaskOutcome::Unverified` so their visible region is masked.
    pub fn scan_visible_windows(windows: &[VisibleWindowInfo]) -> Vec<(u32, WindowMaskOutcome)> {
        unsafe {
            if !AXIsProcessTrusted() {
                return windows
                    .iter()
                    .map(|w| {
                        (
                            w.window_id,
                            WindowMaskOutcome::Unverified {
                                reason: "Accessibility permission not granted".to_string(),
                            },
                        )
                    })
                    .collect();
            }

            let Some(keys) = AttrKeys::new() else {
                return windows
                    .iter()
                    .map(|w| {
                        (
                            w.window_id,
                            WindowMaskOutcome::Unverified {
                                reason: "Failed to allocate AX attribute keys".to_string(),
                            },
                        )
                    })
                    .collect();
            };
            let Some(k_windows) = cf_string("AXWindows") else {
                return windows
                    .iter()
                    .map(|w| {
                        (
                            w.window_id,
                            WindowMaskOutcome::Unverified {
                                reason: "Failed to allocate AXWindows key".to_string(),
                            },
                        )
                    })
                    .collect();
            };

            let mut pid_windows_cache: HashMap<i32, Vec<(WindowRect, WindowMaskOutcome)>> =
                HashMap::new();
            let mut results = Vec::with_capacity(windows.len());

            for win in windows {
                // Hard-blocked apps and non-safe floating layers are unconditionally masked.
                if must_black_out_window(win) {
                    results.push((
                        win.window_id,
                        WindowMaskOutcome::Unverified {
                            reason: format!(
                                "Window {} ({:?}, layer={}) unconditionally blacked out by policy",
                                win.window_id, win.bundle_id, win.layer
                            ),
                        },
                    ));
                    continue;
                }
                if win.layer != 0 {
                    results.push((
                        win.window_id,
                        WindowMaskOutcome::Verified {
                            secure_rects: Vec::new(),
                        },
                    ));
                    continue;
                }

                let per_pid = pid_windows_cache.entry(win.pid).or_insert_with(|| {
                    let Some(app_elem) = CFRef::from_owned(AXUIElementCreateApplication(win.pid))
                    else {
                        return Vec::new();
                    };
                    AXUIElementSetMessagingTimeout(app_elem.as_ptr(), 0.4);
                    try_enable_web_accessibility(app_elem.as_ptr(), win.bundle_id.as_deref());

                    let ax_wins = copy_children(app_elem.as_ptr(), &k_windows);
                    let mut collected = Vec::with_capacity(ax_wins.len());
                    for ax_win in &ax_wins {
                        let (Some(pt), Some(sz)) = (
                            get_point_attr(ax_win.as_ptr(), &keys.position),
                            get_size_attr(ax_win.as_ptr(), &keys.size),
                        ) else {
                            continue;
                        };
                        let wrect = WindowRect {
                            x: pt.x,
                            y: pt.y,
                            width: sz.width,
                            height: sz.height,
                        };
                        let mut scan = SecureScanResult {
                            secure_rects: Vec::new(),
                            has_web_indicator: false,
                            visited_nodes: 0,
                            truncated: false,
                        };
                        let mut visited = VisitedSet::new();
                        walk_secure_only(&keys, ax_win, &mut visited, 0, &mut scan);
                        let outcome =
                            evaluate_browser_secure_scan(win.bundle_id.as_deref(), &scan);
                        collected.push((wrect, outcome));
                    }
                    collected
                });

                let matched = per_pid
                    .iter()
                    .find(|(wrect, _)| rects_match(*wrect, win.bounds, 4.0))
                    .map(|(_, outcome)| outcome.clone());

                let outcome = matched.unwrap_or_else(|| WindowMaskOutcome::Unverified {
                    reason: format!(
                        "Could not match CGWindow {} ({:?}) to an AX window",
                        win.window_id, win.bundle_id
                    ),
                });
                results.push((win.window_id, outcome));
            }

            results
        }
    }
}

/// Lists all visible normal-layer on-screen windows in front-to-back z-order.
pub fn list_visible_windows() -> Result<Vec<VisibleWindowInfo>, String> {
    #[cfg(target_os = "macos")]
    {
        macos::list_visible_windows()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Visible window enumeration is not implemented on this platform".to_string())
    }
}

/// Scans every visible on-screen window for secure password fields using the
/// dedicated high-cap scanner. Windows that cannot be verified are returned as
/// `WindowMaskOutcome::Unverified` so callers black out their visible region.
pub fn scan_visible_windows(windows: &[VisibleWindowInfo]) -> Vec<(u32, WindowMaskOutcome)> {
    #[cfg(target_os = "macos")]
    {
        macos::scan_visible_windows(windows)
    }
    #[cfg(not(target_os = "macos"))]
    {
        windows
            .iter()
            .map(|w| {
                (
                    w.window_id,
                    WindowMaskOutcome::Unverified {
                        reason: "Per-window AX scanning is not implemented on this platform"
                            .to_string(),
                    },
                )
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safety::SAFETY_TEST_LOCK;

    #[test]
    fn test_clamp_bounds_validation() {
        assert_eq!(clamp_max_depth(None), DEFAULT_MAX_DEPTH);
        assert_eq!(clamp_max_depth(Some(0)), 1);
        assert_eq!(clamp_max_depth(Some(8)), 8);
        assert_eq!(clamp_max_depth(Some(999)), MAX_ALLOWED_DEPTH);

        assert_eq!(clamp_max_elements(None), DEFAULT_MAX_ELEMENTS);
        assert_eq!(clamp_max_elements(Some(0)), 1);
        assert_eq!(clamp_max_elements(Some(250)), 250);
        assert_eq!(clamp_max_elements(Some(9999)), MAX_ALLOWED_ELEMENTS);
    }

    #[test]
    fn test_format_ax_tree_compact_with_elements() {
        let snapshot = AXTreeSnapshot {
            app_name: "Notes".to_string(),
            bundle_id: Some("com.apple.Notes".to_string()),
            pid: Some(1234),
            elements: vec![
                AXElementInfo {
                    index: 0,
                    role: "AXButton".to_string(),
                    title: Some("Save".to_string()),
                    description: None,
                    value: None,
                    x: 412.4,
                    y: 239.7,
                    width: 80.0,
                    height: 28.0,
                    actions: vec!["AXPress".to_string()],
                    focused: false,
                },
                AXElementInfo {
                    index: 1,
                    role: "AXTextField".to_string(),
                    title: Some("Title".to_string()),
                    description: None,
                    value: Some("Sprint Plan".to_string()),
                    x: 100.0,
                    y: 120.0,
                    width: 300.0,
                    height: 32.0,
                    actions: vec!["AXConfirm".to_string(), "AXShowMenu".to_string()],
                    focused: true,
                },
            ],
            truncated: true,
            platform: "macos".to_string(),
            error: None,
        };

        let formatted = format_ax_tree_compact(&snapshot);
        assert!(formatted.contains("App: Notes (com.apple.Notes) [pid=1234] | 2 elements (truncated)"));
        assert!(formatted.contains("[0] AXButton \"Save\" @(412,240 80x28) actions=[AXPress]"));
        assert!(formatted.contains("[1] AXTextField \"Title\" val=\"Sprint Plan\" @(100,120 300x32) [focused] actions=[AXConfirm,AXShowMenu]"));
        assert!(formatted.contains("... (truncated at 2 elements)"));
    }

    #[test]
    fn test_format_ax_tree_compact_error_and_empty() {
        let denied = AXTreeSnapshot {
            app_name: String::new(),
            bundle_id: None,
            pid: None,
            elements: Vec::new(),
            truncated: false,
            platform: "macos".to_string(),
            error: Some("Accessibility permission not granted".to_string()),
        };
        let denied_text = format_ax_tree_compact(&denied);
        assert!(denied_text.contains("Error: Accessibility permission not granted"));

        let empty = AXTreeSnapshot {
            app_name: "Finder".to_string(),
            bundle_id: Some("com.apple.finder".to_string()),
            pid: Some(500),
            elements: Vec::new(),
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        let empty_text = format_ax_tree_compact(&empty);
        assert!(empty_text.contains("App: Finder (com.apple.finder) [pid=500] | 0 elements"));
        assert!(empty_text.contains("(no accessible elements found)"));
    }

    #[test]
    fn test_is_meaningful_element_filtering() {
        // Zero bounds are always excluded
        assert!(!is_meaningful_element(
            "AXButton",
            &Some("Save".to_string()),
            &None,
            &None,
            0.0,
            28.0,
            &["AXPress".to_string()],
            false
        ));

        // Interactive element with bounds is kept
        assert!(is_meaningful_element(
            "AXButton",
            &Some("Save".to_string()),
            &None,
            &None,
            80.0,
            28.0,
            &["AXPress".to_string()],
            false
        ));

        // Static text without content is excluded
        assert!(!is_meaningful_element(
            "AXStaticText",
            &None,
            &None,
            &None,
            100.0,
            20.0,
            &[],
            false
        ));

        // Static text with value is kept
        assert!(is_meaningful_element(
            "AXStaticText",
            &None,
            &None,
            &Some("Hello".to_string()),
            100.0,
            20.0,
            &[],
            false
        ));

        // Unlabeled container group is excluded (we still walk its children)
        assert!(!is_meaningful_element(
            "AXGroup",
            &None,
            &None,
            &None,
            500.0,
            400.0,
            &[],
            false
        ));
    }

    #[test]
    fn test_perform_action_respects_kill_switch_and_paused_session() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        crate::safety::kill_switch::reset_kill_switch();
        crate::session::reset_session_for_tests();

        // Active kill switch must block AX actions immediately
        crate::safety::kill_switch::trigger_kill_switch("unit test kill switch");
        let killed = perform_accessibility_action(0, "AXPress");
        assert!(!killed.success);
        assert!(killed.message.contains("Emergency Kill Switch"));
        crate::safety::kill_switch::reset_kill_switch();

        // Paused session must block AX actions
        crate::session::pause_session(None, Some("User moved mouse".to_string()));
        let paused = perform_accessibility_action(0, "");
        assert!(!paused.success);
        assert_eq!(paused.action, "AXPress");
        assert!(paused.message.contains("paused"));

        // Clean up global state
        crate::session::reset_session_for_tests();
    }

    #[test]
    fn test_normalize_action_name() {
        assert_eq!(normalize_action_name(""), "AXPress");
        assert_eq!(normalize_action_name("   "), "AXPress");
        assert_eq!(normalize_action_name(" AXShowMenu "), "AXShowMenu");
    }

    #[test]
    fn test_extract_secure_field_rects_and_fail_closed() {
        let err_snap = AXTreeSnapshot {
            app_name: String::new(),
            bundle_id: None,
            pid: None,
            elements: Vec::new(),
            truncated: false,
            platform: "macos".to_string(),
            error: Some("Accessibility permission not granted".to_string()),
        };
        assert!(
            extract_secure_field_rects(&err_snap).is_err(),
            "Snapshot with error must fail closed"
        );

        let snap = AXTreeSnapshot {
            app_name: "Login".to_string(),
            bundle_id: Some("com.example.login".to_string()),
            pid: Some(42),
            elements: vec![
                AXElementInfo {
                    index: 0,
                    role: "AXTextField".to_string(),
                    title: Some("Username".to_string()),
                    description: None,
                    value: Some("alice".to_string()),
                    x: 100.0,
                    y: 100.0,
                    width: 200.0,
                    height: 30.0,
                    actions: vec![],
                    focused: false,
                },
                AXElementInfo {
                    index: 1,
                    role: "AXSecureTextField".to_string(),
                    title: Some("Password".to_string()),
                    description: None,
                    value: None,
                    x: 100.0,
                    y: 150.0,
                    width: 200.0,
                    height: 30.0,
                    actions: vec![],
                    focused: true,
                },
                AXElementInfo {
                    index: 2,
                    role: "password text".to_string(),
                    title: None,
                    description: None,
                    value: None,
                    x: 120.0,
                    y: 200.0,
                    width: 180.0,
                    height: 24.0,
                    actions: vec![],
                    focused: false,
                },
                AXElementInfo {
                    index: 3,
                    role: "AXSecureTextField".to_string(),
                    title: Some("ZeroSize".to_string()),
                    description: None,
                    value: None,
                    x: 0.0,
                    y: 0.0,
                    width: 0.0,
                    height: 20.0,
                    actions: vec![],
                    focused: false,
                },
            ],
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        let rects = extract_secure_field_rects(&snap).expect("Should extract secure rects");
        assert_eq!(
            rects,
            vec![(100.0, 150.0, 200.0, 30.0), (120.0, 200.0, 180.0, 24.0)]
        );
    }

    #[test]
    fn test_browser_unconfirmed_ax_tree_fails_closed() {
        let chrome_empty = AXTreeSnapshot {
            app_name: "Google Chrome".to_string(),
            bundle_id: Some("com.google.Chrome".to_string()),
            pid: Some(900),
            elements: vec![],
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        assert!(extract_secure_field_rects(&chrome_empty).is_err());

        let chrome_toolbar_only = AXTreeSnapshot {
            app_name: "Google Chrome".to_string(),
            bundle_id: Some("com.google.Chrome".to_string()),
            pid: Some(900),
            elements: vec![AXElementInfo {
                index: 0,
                role: "AXButton".to_string(),
                title: Some("Back".to_string()),
                description: None,
                value: None,
                x: 10.0,
                y: 40.0,
                width: 24.0,
                height: 24.0,
                actions: vec![],
                focused: false,
            }],
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        assert!(
            extract_secure_field_rects(&chrome_toolbar_only).is_err(),
            "Browser exposing only chrome buttons without web content must fail closed"
        );

        let chrome_truncated = AXTreeSnapshot {
            app_name: "Google Chrome".to_string(),
            bundle_id: Some("com.google.Chrome".to_string()),
            pid: Some(900),
            elements: vec![AXElementInfo {
                index: 0,
                role: "AXWebArea".to_string(),
                title: Some("Page".to_string()),
                description: None,
                value: None,
                x: 0.0,
                y: 80.0,
                width: 1200.0,
                height: 800.0,
                actions: vec![],
                focused: false,
            }],
            truncated: true,
            platform: "macos".to_string(),
            error: None,
        };
        assert!(
            extract_secure_field_rects(&chrome_truncated).is_err(),
            "Truncated browser AX tree cannot confirm all password fields"
        );

        let chrome_confirmed = AXTreeSnapshot {
            app_name: "Google Chrome".to_string(),
            bundle_id: Some("com.google.Chrome".to_string()),
            pid: Some(900),
            elements: vec![AXElementInfo {
                index: 0,
                role: "AXSecureTextField".to_string(),
                title: Some("Password".to_string()),
                description: None,
                value: None,
                x: 200.0,
                y: 300.0,
                width: 220.0,
                height: 32.0,
                actions: vec![],
                focused: true,
            }],
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        let rects = extract_secure_field_rects(&chrome_confirmed)
            .expect("Confirmed browser AX tree should return secure rects");
        assert_eq!(rects, vec![(200.0, 300.0, 220.0, 32.0)]);
    }

    #[test]
    fn test_background_browser_password_masked_while_textedit_focused() {
        let textedit = VisibleWindowInfo {
            window_id: 1,
            pid: 100,
            bundle_id: Some("com.apple.textedit".to_string()),
            bounds: WindowRect { x: 0.0, y: 0.0, width: 600.0, height: 500.0 },
            layer: 0,
            z_order: 0,
        };
        let safari_behind = VisibleWindowInfo {
            window_id: 2,
            pid: 200,
            bundle_id: Some("com.apple.safari".to_string()),
            bounds: WindowRect { x: 400.0, y: 50.0, width: 800.0, height: 600.0 },
            layer: 0,
            z_order: 1,
        };
        let pw_rect = WindowRect { x: 700.0, y: 200.0, width: 220.0, height: 32.0 };
        let windows = vec![textedit, safari_behind];
        let scans = vec![
            (1, WindowMaskOutcome::Verified { secure_rects: vec![] }),
            (2, WindowMaskOutcome::Verified { secure_rects: vec![pw_rect] }),
        ];

        let masks = compute_masks_for_visible_windows(&windows, &windows, &scans);
        assert!(
            masks.contains(&pw_rect),
            "Background browser password field must be masked even when TextEdit is frontmost"
        );
    }

    #[test]
    fn test_overlapping_windows_only_black_out_visible_region_of_unverified_window() {
        let fg_verified = VisibleWindowInfo {
            window_id: 10,
            pid: 100,
            bundle_id: Some("com.apple.textedit".to_string()),
            bounds: WindowRect { x: 0.0, y: 0.0, width: 400.0, height: 400.0 },
            layer: 0,
            z_order: 0,
        };
        let bg_unverified = VisibleWindowInfo {
            window_id: 20,
            pid: 200,
            bundle_id: Some("com.google.chrome".to_string()),
            bounds: WindowRect { x: 200.0, y: 0.0, width: 400.0, height: 400.0 },
            layer: 0,
            z_order: 1,
        };
        let windows = vec![fg_verified, bg_unverified];
        let scans = vec![
            (10, WindowMaskOutcome::Verified { secure_rects: vec![] }),
            (20, WindowMaskOutcome::Unverified { reason: "web AX unavailable".to_string() }),
        ];

        let masks = compute_masks_for_visible_windows(&windows, &windows, &scans);
        // Only the uncovered strip x=[400..600], y=[0..400] of the background browser should be masked!
        assert_eq!(masks.len(), 1);
        assert_eq!(masks[0], WindowRect { x: 400.0, y: 0.0, width: 200.0, height: 400.0 });
    }

    #[test]
    fn test_window_moved_between_ax_read_and_capture_masks_union() {
        let pre = vec![VisibleWindowInfo {
            window_id: 42,
            pid: 200,
            bundle_id: Some("com.google.chrome".to_string()),
            bounds: WindowRect { x: 100.0, y: 100.0, width: 500.0, height: 400.0 },
            layer: 0,
            z_order: 0,
        }];
        let post = vec![VisibleWindowInfo {
            window_id: 42,
            pid: 200,
            bundle_id: Some("com.google.chrome".to_string()),
            bounds: WindowRect { x: 250.0, y: 120.0, width: 500.0, height: 400.0 },
            layer: 0,
            z_order: 0,
        }];
        let scans = vec![(42, WindowMaskOutcome::Verified { secure_rects: vec![] })];

        let masks = compute_masks_for_visible_windows(&pre, &post, &scans);
        assert_eq!(
            masks,
            vec![WindowRect { x: 100.0, y: 100.0, width: 650.0, height: 420.0 }],
            "Moved window must black out the union of pre and post bounds"
        );
    }

    #[test]
    fn test_new_window_appearing_during_capture_is_blacked_out() {
        let pre = vec![VisibleWindowInfo {
            window_id: 1,
            pid: 100,
            bundle_id: Some("com.apple.textedit".to_string()),
            bounds: WindowRect { x: 0.0, y: 0.0, width: 400.0, height: 400.0 },
            layer: 0,
            z_order: 0,
        }];
        let post = vec![
            VisibleWindowInfo {
                window_id: 99,
                pid: 300,
                bundle_id: Some("com.apple.safari".to_string()),
                bounds: WindowRect { x: 500.0, y: 100.0, width: 300.0, height: 200.0 },
                layer: 0,
                z_order: 0,
            },
            pre[0].clone(),
        ];
        let scans = vec![(1, WindowMaskOutcome::Verified { secure_rects: vec![] })];

        let masks = compute_masks_for_visible_windows(&pre, &post, &scans);
        assert!(
            masks.contains(&WindowRect { x: 500.0, y: 100.0, width: 300.0, height: 200.0 }),
            "Window appearing between AX read and capture must be blacked out"
        );
    }

    #[test]
    fn test_large_browser_page_over_400_elements_confirmed_by_dedicated_scan() {
        let scan = SecureScanResult {
            secure_rects: vec![WindowRect { x: 300.0, y: 400.0, width: 200.0, height: 30.0 }],
            has_web_indicator: true,
            visited_nodes: 2500, // Well past the general MAX_ALLOWED_ELEMENTS=400!
            truncated: false,
        };
        let outcome = evaluate_browser_secure_scan(Some("com.google.chrome"), &scan);
        assert_eq!(
            outcome,
            WindowMaskOutcome::Verified {
                secure_rects: vec![WindowRect { x: 300.0, y: 400.0, width: 200.0, height: 30.0 }],
            }
        );

        let unconfirmed_scan = SecureScanResult {
            secure_rects: vec![],
            has_web_indicator: false,
            visited_nodes: 12,
            truncated: false,
        };
        assert!(matches!(
            evaluate_browser_secure_scan(Some("com.google.chrome"), &unconfirmed_scan),
            WindowMaskOutcome::Unverified { .. }
        ));

        let truncated_scan = SecureScanResult {
            secure_rects: vec![],
            has_web_indicator: true,
            visited_nodes: SECURE_FIELD_SCAN_MAX_NODES,
            truncated: true,
        };
        assert!(matches!(
            evaluate_browser_secure_scan(Some("com.apple.safari"), &truncated_scan),
            WindowMaskOutcome::Unverified { .. }
        ));
    }

    #[test]
    fn test_hard_blocked_background_app_always_blacked_out() {
        let textedit = VisibleWindowInfo {
            window_id: 1,
            pid: 100,
            bundle_id: Some("com.apple.textedit".to_string()),
            bounds: WindowRect { x: 0.0, y: 0.0, width: 400.0, height: 400.0 },
            layer: 0,
            z_order: 0,
        };
        let password_mgr_behind = VisibleWindowInfo {
            window_id: 2,
            pid: 200,
            bundle_id: Some("com.1password".to_string()),
            bounds: WindowRect { x: 400.0, y: 0.0, width: 500.0, height: 500.0 },
            layer: 0,
            z_order: 1,
        };
        let windows = vec![textedit, password_mgr_behind];
        // Even if an AX scan mistakenly claimed Verified with no AXSecureTextField rects
        // (e.g. plaintext password displayed in background), the window MUST be blacked out.
        let scans = vec![
            (1, WindowMaskOutcome::Verified { secure_rects: vec![] }),
            (2, WindowMaskOutcome::Verified { secure_rects: vec![] }),
        ];

        let masks = compute_masks_for_visible_windows(&windows, &windows, &scans);
        assert!(
            masks.contains(&WindowRect { x: 400.0, y: 0.0, width: 500.0, height: 500.0 }),
            "Hard-blocked background app must always be blacked out even if scan returned Verified"
        );
    }

    #[test]
    fn test_nonzero_layer_windows_blacked_out_unless_known_safe_system_ui() {
        let safe_dock = VisibleWindowInfo {
            window_id: 10,
            pid: 50,
            bundle_id: Some("com.apple.dock".to_string()),
            bounds: WindowRect { x: 0.0, y: 740.0, width: 1280.0, height: 60.0 },
            layer: 20,
            z_order: 0,
        };
        let otp_notification = VisibleWindowInfo {
            window_id: 11,
            pid: 60,
            bundle_id: Some("com.apple.notificationcenterui".to_string()),
            bounds: WindowRect { x: 920.0, y: 30.0, width: 340.0, height: 90.0 },
            layer: 25,
            z_order: 1,
        };
        let floating_popup = VisibleWindowInfo {
            window_id: 12,
            pid: 70,
            bundle_id: Some("com.some.floatinghelper".to_string()),
            bounds: WindowRect { x: 300.0, y: 200.0, width: 400.0, height: 300.0 },
            layer: 3,
            z_order: 2,
        };

        assert!(is_known_safe_system_ui_bundle(Some("com.apple.dock")));
        assert!(is_known_safe_system_ui_bundle(Some("com.apple.systemuiserver")));
        assert!(is_known_safe_system_ui_bundle(Some("com.apple.controlcenter")));
        assert!(is_known_safe_system_ui_bundle(Some("com.apple.windowserver")));
        assert!(!is_known_safe_system_ui_bundle(Some("com.apple.notificationcenterui")));
        assert!(!is_known_safe_system_ui_bundle(Some("com.some.floatinghelper")));

        let windows = vec![safe_dock, otp_notification, floating_popup];
        let scans = vec![
            (10, WindowMaskOutcome::Verified { secure_rects: vec![] }),
            (11, WindowMaskOutcome::Verified { secure_rects: vec![] }),
            (12, WindowMaskOutcome::Verified { secure_rects: vec![] }),
        ];

        let masks = compute_masks_for_visible_windows(&windows, &windows, &scans);
        assert!(
            !masks.contains(&WindowRect { x: 0.0, y: 740.0, width: 1280.0, height: 60.0 }),
            "Known-safe Dock layer should remain visible"
        );
        assert!(
            masks.contains(&WindowRect { x: 920.0, y: 30.0, width: 340.0, height: 90.0 }),
            "Notification Center OTP banner on non-zero layer must be blacked out"
        );
        assert!(
            masks.contains(&WindowRect { x: 300.0, y: 200.0, width: 400.0, height: 300.0 }),
            "Unknown floating popup on non-zero layer must be blacked out"
        );
    }
}
