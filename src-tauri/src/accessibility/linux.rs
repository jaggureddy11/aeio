//! Linux AT-SPI2 (`gi.repository.Atspi`) accessibility backend.
//!
//! Pure-Rust JSON parsing and Python script builders remain compiled on all platforms so
//! unit tests verify schema handling and script invariants from macOS/Windows CI.

use super::{clean_opt_text, AXActionResult, AXElementInfo, AXTreeSnapshot};
use serde_json::Value;

/// Maps Linux AT-SPI2 role names to canonical Aeio AX role names.
pub fn normalize_atspi_role(role: &str) -> String {
    let trimmed = role.trim();
    if trimmed.is_empty() {
        return "AXUnknown".to_string();
    }
    if trimmed.starts_with("AX") {
        return trimmed.to_string();
    }
    match trimmed.to_lowercase().as_str() {
        "push button" | "button" | "toggle button" => "AXButton",
        "text" | "entry" => "AXTextField",
        "password text" => "AXSecureTextField",
        "document text" | "document web" => "AXTextArea",
        "combo box" => "AXComboBox",
        "check box" => "AXCheckBox",
        "radio button" => "AXRadioButton",
        "link" => "AXLink",
        "page tab" => "AXTab",
        "page tab list" => "AXTabGroup",
        "menu" | "menu bar" => "AXMenu",
        "menu item" | "check menu item" | "radio menu item" => "AXMenuItem",
        "slider" => "AXSlider",
        "spin button" => "AXIncrementor",
        "label" | "static" => "AXStaticText",
        "heading" => "AXHeading",
        "image" | "icon" => "AXImage",
        "list item" | "table row" => "AXRow",
        "table cell" => "AXCell",
        "tree item" => "AXOutlineRow",
        "frame" | "window" | "dialog" => "AXWindow",
        "panel" | "filler" | "grouping" => "AXGroup",
        other => return format!("AX{}", other.replace(' ', "")),
    }
    .to_string()
}

fn parse_finite_f64(val: Option<&Value>) -> f64 {
    val.and_then(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
}

fn parse_string_list(val: Option<&Value>) -> Vec<String> {
    match val {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect(),
        _ => Vec::new(),
    }
}

/// Parses JSON output produced by the Linux AT-SPI2 Python collector
/// into an [`AXTreeSnapshot`] with `platform = "linux_atspi"`.
pub fn parse_linux_atspi_json(raw: &str) -> Result<AXTreeSnapshot, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Linux AT-SPI2 returned empty output.".to_string());
    }

    let root: Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Failed to parse Linux AT-SPI2 JSON: {}", e))?;

    let app_name = root
        .get("app_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let bundle_id = clean_opt_text(
        root.get("bundle_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    );

    let pid = root
        .get("pid")
        .and_then(|v| v.as_i64())
        .and_then(|n| i32::try_from(n).ok())
        .filter(|&p| p > 0);

    let truncated = root
        .get("truncated")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let error = clean_opt_text(
        root.get("error")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    );

    let mut elements = Vec::new();
    if let Some(Value::Array(arr)) = root.get("elements") {
        elements.reserve(arr.len());
        for (fallback_idx, item) in arr.iter().enumerate() {
            let index = item
                .get("index")
                .and_then(|v| v.as_u64())
                .and_then(|n| usize::try_from(n).ok())
                .unwrap_or(fallback_idx);

            let raw_role = item.get("role").and_then(|v| v.as_str()).unwrap_or("");
            let role = normalize_atspi_role(raw_role);

            let title = clean_opt_text(
                item.get("title")
                    .or_else(|| item.get("name"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            );
            let description = clean_opt_text(
                item.get("description")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            );

            let is_password = raw_role.eq_ignore_ascii_case("password text")
                || role == "AXSecureTextField"
                || item
                    .get("is_password")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);

            let value = if is_password {
                None
            } else {
                clean_opt_text(
                    item.get("value")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                )
            };

            let x = parse_finite_f64(item.get("x"));
            let y = parse_finite_f64(item.get("y"));
            let width = parse_finite_f64(item.get("width"));
            let height = parse_finite_f64(item.get("height"));
            let actions = parse_string_list(item.get("actions"));
            let focused = item
                .get("focused")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            elements.push(AXElementInfo {
                index,
                role,
                title,
                description,
                value,
                x,
                y,
                width,
                height,
                actions,
                focused,
            });
        }
    }

    Ok(AXTreeSnapshot {
        app_name,
        bundle_id,
        pid,
        elements,
        truncated,
        platform: "linux_atspi".to_string(),
        error,
    })
}

/// Parses JSON output produced by the Linux AT-SPI2 action Python script.
pub fn parse_linux_atspi_action_json(
    raw: &str,
    element_index: usize,
    action: &str,
) -> AXActionResult {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return AXActionResult {
            success: false,
            action: action.to_string(),
            element_index,
            message: "Linux AT-SPI2 action returned empty output.".to_string(),
        };
    }

    match serde_json::from_str::<Value>(trimmed) {
        Ok(val) => {
            let success = val
                .get("success")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let message = val
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or(if success {
                    "Action completed."
                } else {
                    "Action failed."
                })
                .to_string();
            AXActionResult {
                success,
                action: action.to_string(),
                element_index,
                message,
            }
        }
        Err(e) => AXActionResult {
            success: false,
            action: action.to_string(),
            element_index,
            message: format!("Failed to parse Linux AT-SPI2 action JSON: {}", e),
        },
    }
}

/// Builds the Python AT-SPI2 tree-walk script executed via `python3 -c`.
#[allow(dead_code)]
pub fn build_atspi_tree_script(max_depth: usize, max_elements: usize) -> String {
    format!(
        r#"
import json, sys
from collections import deque

try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
except Exception as exc:
    print(json.dumps({{"app_name": "", "bundle_id": None, "pid": None, "truncated": False, "elements": [], "error": f"AT-SPI2 bindings unavailable (install python3-gi / gir1.2-atspi-2.0): {{exc}}"}}))
    sys.exit(0)

def find_active_window():
    desktop = Atspi.get_desktop(0)
    fallback_app = None
    fallback_win = None
    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        if app is None:
            continue
        for j in range(app.get_child_count()):
            win = app.get_child_at_index(j)
            if win is None:
                continue
            if fallback_win is None:
                fallback_app, fallback_win = app, win
            try:
                states = win.get_state_set()
                if states.contains(Atspi.StateType.ACTIVE) or states.contains(Atspi.StateType.FOCUSED):
                    return app, win
            except Exception:
                continue
    return fallback_app, fallback_win

try:
    app, win = find_active_window()
    if app is None or win is None:
        print(json.dumps({{"app_name": "", "bundle_id": None, "pid": None, "truncated": False, "elements": [], "error": "No active AT-SPI2 window found"}}))
        sys.exit(0)

    app_name = app.get_name() or ""
    pid = None
    try:
        pid = int(app.get_process_id())
    except Exception:
        pass

    max_depth = {max_depth}
    max_elements = {max_elements}
    elements = []
    truncated = False
    queue = deque([(win, 0)])

    interactive_roles = {{
        "push button", "button", "toggle button", "text", "entry",
        "password text", "document text", "document web", "combo box",
        "check box", "radio button", "link", "page tab", "page tab list",
        "menu item", "check menu item", "radio menu item", "slider", "spin button"
    }}

    while queue and not truncated:
        node, depth = queue.popleft()
        try:
            role = (node.get_role_name() or "").strip()
            name = (node.get_name() or "").strip()
            desc = (node.get_description() or "").strip()
            states = node.get_state_set()
            focused = bool(states.contains(Atspi.StateType.FOCUSED))

            comp = node.get_component_iface()
            if comp is not None and depth > 0:
                ext = comp.get_extents(Atspi.CoordType.SCREEN)
                if ext.width > 0 and ext.height > 0:
                    actions = []
                    act_iface = node.get_action_iface()
                    if act_iface is not None:
                        try:
                            for k in range(act_iface.get_n_actions()):
                                act_name = act_iface.get_action_name(k)
                                if act_name:
                                    actions.append(act_name)
                        except Exception:
                            pass

                    value = None
                    if role.lower() != "password text":
                        txt_iface = node.get_text_iface()
                        if txt_iface is not None:
                            try:
                                count = min(txt_iface.get_character_count(), 240)
                                if count > 0:
                                    value = txt_iface.get_text(0, count)
                            except Exception:
                                pass

                    has_label = bool(name or desc or value)
                    keep = (
                        role.lower() in interactive_roles
                        or bool(actions)
                        or focused
                        or (role.lower() in ("label", "static", "heading") and has_label)
                    )
                    if keep:
                        if len(elements) >= max_elements:
                            truncated = True
                            break
                        elements.append({{
                            "index": len(elements),
                            "role": role,
                            "name": name,
                            "description": desc,
                            "value": value,
                            "is_password": role.lower() == "password text",
                            "x": float(ext.x),
                            "y": float(ext.y),
                            "width": float(ext.width),
                            "height": float(ext.height),
                            "actions": actions,
                            "focused": focused,
                        }})

            if depth < max_depth:
                count = node.get_child_count()
                for idx in range(count):
                    child = node.get_child_at_index(idx)
                    if child is not None:
                        queue.append((child, depth + 1))
        except Exception:
            continue

    print(json.dumps({{
        "app_name": app_name,
        "bundle_id": None,
        "pid": pid,
        "truncated": truncated,
        "elements": elements,
        "error": None,
    }}))
except Exception as exc:
    print(json.dumps({{"app_name": "", "bundle_id": None, "pid": None, "truncated": False, "elements": [], "error": str(exc)}}))
"#,
        max_depth = max_depth,
        max_elements = max_elements
    )
}

/// Builds the Python AT-SPI2 action script invoking `do_action_by_name` semantics via `Atspi.Action`.
/// Target metadata is read from `sys.argv[1]` to avoid code injection.
#[allow(dead_code)]
pub fn build_atspi_action_script() -> String {
    r#"
import json, sys
from collections import deque

try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
except Exception as exc:
    print(json.dumps({"success": False, "message": f"AT-SPI2 bindings unavailable: {exc}"}))
    sys.exit(0)

def do_action_by_name(act_iface, requested):
    if act_iface is None:
        return False, "Element exposes no AT-SPI2 Action interface."
    n = act_iface.get_n_actions()
    names = [(i, (act_iface.get_action_name(i) or "").strip()) for i in range(n)]
    req_low = requested.strip().lower()
    candidates = [req_low]
    if req_low in ("axpress", "press", "click"):
        candidates = ["click", "press", "activate", "toggle", "jump", req_low]
    for cand in candidates:
        for i, nm in names:
            if nm.lower() == cand:
                ok = bool(act_iface.do_action(i))
                return ok, f"do_action('{nm}') -> {ok}"
    available = ", ".join(nm for _, nm in names if nm)
    return False, f"Action '{requested}' not supported. Available: [{available}]"

try:
    target = json.loads(sys.argv[1])
    target_pid = int(target["pid"])
    max_depth = int(target["max_depth"])
    target_title = (target.get("title") or "").strip()
    tx, ty, tw, th = float(target["x"]), float(target["y"]), float(target["width"]), float(target["height"])
    action_req = str(target.get("action") or "AXPress")

    desktop = Atspi.get_desktop(0)
    app = None
    for i in range(desktop.get_child_count()):
        cand = desktop.get_child_at_index(i)
        if cand is None:
            continue
        try:
            if int(cand.get_process_id()) == target_pid:
                app = cand
                break
        except Exception:
            continue
    if app is None:
        print(json.dumps({"success": False, "message": f"Could not find AT-SPI2 application for pid {target_pid}."}))
        sys.exit(0)

    best_node = None
    best_dist = float("inf")
    queue = deque([(app, 0)])
    while queue:
        node, depth = queue.popleft()
        try:
            comp = node.get_component_iface()
            if comp is not None and depth > 0:
                ext = comp.get_extents(Atspi.CoordType.SCREEN)
                if ext.width > 0 and ext.height > 0:
                    name = (node.get_name() or "").strip()
                    dist = abs(ext.x - tx) + abs(ext.y - ty) + abs(ext.width - tw) + abs(ext.height - th)
                    if (not target_title or name == target_title) and dist < best_dist:
                        best_dist = dist
                        best_node = node
                        if dist <= 2.0:
                            break
            if depth < max_depth:
                for idx in range(node.get_child_count()):
                    child = node.get_child_at_index(idx)
                    if child is not None:
                        queue.append((child, depth + 1))
        except Exception:
            continue

    if best_node is None or best_dist > 12.0:
        print(json.dumps({"success": False, "message": "Target AT-SPI2 element could not be re-located; UI may have changed."}))
        sys.exit(0)

    ok, msg = do_action_by_name(best_node.get_action_iface(), action_req)
    print(json.dumps({"success": ok, "message": msg}))
except Exception as exc:
    print(json.dumps({"success": False, "message": str(exc)}))
"#
    .to_string()
}

#[cfg(target_os = "linux")]
fn run_python_with_timeout(
    script: &str,
    arg: Option<&str>,
    timeout: std::time::Duration,
) -> Result<String, String> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    let mut cmd = Command::new("python3");
    cmd.arg("-c").arg(script);
    if let Some(a) = arg {
        cmd.arg(a);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn python3 for AT-SPI2: {}", e))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_status)) => break,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Linux AT-SPI2 inspection timed out.".to_string());
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Failed waiting on AT-SPI2 python3 process: {}", e));
            }
        }
    }

    let mut stdout = String::new();
    if let Some(mut out) = child.stdout.take() {
        let _ = out.read_to_string(&mut stdout);
    }
    let mut stderr = String::new();
    if let Some(mut err) = child.stderr.take() {
        let _ = err.read_to_string(&mut stderr);
    }

    if stdout.trim().is_empty() && !stderr.trim().is_empty() {
        return Err(format!("AT-SPI2 python3 error: {}", stderr.trim()));
    }
    Ok(stdout)
}

#[cfg(target_os = "linux")]
pub(crate) fn capture_tree(max_depth: usize, max_elements: usize) -> AXTreeSnapshot {
    let script = build_atspi_tree_script(max_depth, max_elements);
    match run_python_with_timeout(&script, None, std::time::Duration::from_secs(5)) {
        Ok(raw) => match parse_linux_atspi_json(&raw) {
            Ok(snapshot) => {
                super::store_snapshot(
                    snapshot.pid,
                    max_depth,
                    max_elements,
                    snapshot.elements.clone(),
                );
                snapshot
            }
            Err(err) => {
                super::store_snapshot(None, max_depth, max_elements, Vec::new());
                AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "linux_atspi".to_string(),
                    error: Some(err),
                }
            }
        },
        Err(err) => {
            super::store_snapshot(None, max_depth, max_elements, Vec::new());
            AXTreeSnapshot {
                app_name: String::new(),
                bundle_id: None,
                pid: None,
                elements: Vec::new(),
                truncated: false,
                platform: "linux_atspi".to_string(),
                error: Some(err),
            }
        }
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn perform_linux_atspi_action(element_index: usize, action_name: &str) -> AXActionResult {
    if crate::safety::kill_switch::is_halt_active() {
        return AXActionResult {
            success: false,
            action: action_name.to_string(),
            element_index,
            message: "Action refused: Emergency Kill Switch is currently active.".to_string(),
        };
    }
    if let Err(err) = crate::session::ensure_session_can_act() {
        return AXActionResult {
            success: false,
            action: action_name.to_string(),
            element_index,
            message: err,
        };
    }

    let stored = {
        let guard = super::last_snapshot_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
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

    let payload = serde_json::json!({
        "pid": pid,
        "max_depth": snapshot.max_depth,
        "element_index": element_index,
        "role": target.role,
        "title": target.title,
        "x": target.x,
        "y": target.y,
        "width": target.width,
        "height": target.height,
        "action": action_name,
    })
    .to_string();

    crate::session::mark_agent_input_event();
    let script = build_atspi_action_script();
    match run_python_with_timeout(&script, Some(&payload), std::time::Duration::from_secs(5)) {
        Ok(raw) => parse_linux_atspi_action_json(&raw, element_index, action_name),
        Err(err) => AXActionResult {
            success: false,
            action: action_name.to_string(),
            element_index,
            message: err,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_linux_atspi_json_full_snapshot() {
        let sample = r#"{
            "app_name": "gnome-text-editor",
            "bundle_id": null,
            "pid": 2048,
            "truncated": false,
            "error": null,
            "elements": [
                {
                    "index": 0,
                    "role": "push button",
                    "name": "Open",
                    "description": "Open a file",
                    "value": null,
                    "x": 24.0,
                    "y": 48.0,
                    "width": 64.0,
                    "height": 32.0,
                    "actions": ["click"],
                    "focused": false
                },
                {
                    "index": 1,
                    "role": "password text",
                    "name": "API Key",
                    "description": null,
                    "value": "sk-secret-value",
                    "x": 24.0,
                    "y": 96.0,
                    "width": 220.0,
                    "height": 32.0,
                    "actions": ["activate"],
                    "focused": true
                }
            ]
        }"#;

        let snap = parse_linux_atspi_json(sample).unwrap();
        assert_eq!(snap.platform, "linux_atspi");
        assert_eq!(snap.app_name, "gnome-text-editor");
        assert_eq!(snap.pid, Some(2048));
        assert!(!snap.truncated);
        assert_eq!(snap.elements.len(), 2);
        assert_eq!(snap.elements[0].role, "AXButton");
        assert_eq!(snap.elements[0].title.as_deref(), Some("Open"));
        assert_eq!(snap.elements[0].actions, vec!["click".to_string()]);
        // Password text values must never be leaked.
        assert_eq!(snap.elements[1].role, "AXSecureTextField");
        assert_eq!(snap.elements[1].value, None);
        assert!(snap.elements[1].focused);
    }

    #[test]
    fn test_parse_linux_atspi_json_missing_bindings_error() {
        let sample = r#"{
            "app_name": "",
            "bundle_id": null,
            "pid": null,
            "truncated": false,
            "elements": [],
            "error": "AT-SPI2 bindings unavailable (install python3-gi / gir1.2-atspi-2.0): No module named 'gi'"
        }"#;
        let snap = parse_linux_atspi_json(sample).unwrap();
        assert_eq!(snap.platform, "linux_atspi");
        assert!(snap.error.unwrap().contains("AT-SPI2 bindings unavailable"));
    }

    #[test]
    fn test_parse_linux_atspi_action_json_and_scripts() {
        let ok = parse_linux_atspi_action_json(
            r#"{"success": true, "message": "do_action('click') -> True"}"#,
            3,
            "AXPress",
        );
        assert!(ok.success);
        assert_eq!(ok.element_index, 3);
        assert_eq!(ok.action, "AXPress");

        let bad = parse_linux_atspi_action_json("not json", 0, "AXPress");
        assert!(!bad.success);

        let tree_script = build_atspi_tree_script(5, 100);
        assert!(tree_script.contains("gi.repository import Atspi"));
        assert!(tree_script.contains("max_depth = 5"));
        assert!(tree_script.contains("max_elements = 100"));

        let action_script = build_atspi_action_script();
        assert!(action_script.contains("do_action_by_name"));
        assert!(action_script.contains("sys.argv[1]"));
    }
}
