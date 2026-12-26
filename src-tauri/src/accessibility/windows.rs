//! Windows UI Automation (`System.Windows.Automation`) accessibility backend.
//!
//! Pure-Rust JSON parsing and script builders remain compiled on all platforms so
//! unit tests verify schema handling and script invariants from macOS/Linux CI.

use super::{clean_opt_text, AXActionResult, AXElementInfo, AXTreeSnapshot};
use serde_json::Value;

/// Maps Windows UIA `ControlType.ProgrammaticName` values to canonical Aeio AX role names.
pub fn normalize_uia_role(control_type: &str) -> String {
    let trimmed = control_type.trim();
    if trimmed.is_empty() {
        return "AXUnknown".to_string();
    }
    if trimmed.starts_with("AX") {
        return trimmed.to_string();
    }
    let short = trimmed.strip_prefix("ControlType.").unwrap_or(trimmed);
    match short {
        "Button" => "AXButton",
        "Edit" => "AXTextField",
        "Document" => "AXTextArea",
        "ComboBox" => "AXComboBox",
        "CheckBox" => "AXCheckBox",
        "RadioButton" => "AXRadioButton",
        "Hyperlink" => "AXLink",
        "Tab" => "AXTabGroup",
        "TabItem" => "AXTab",
        "Menu" | "MenuBar" => "AXMenu",
        "MenuItem" => "AXMenuItem",
        "Slider" => "AXSlider",
        "Spinner" => "AXIncrementor",
        "Text" => "AXStaticText",
        "Image" => "AXImage",
        "ListItem" | "DataItem" => "AXRow",
        "TreeItem" => "AXOutlineRow",
        "HeaderItem" => "AXHeading",
        "Window" => "AXWindow",
        "Group" | "Pane" | "Custom" => "AXGroup",
        other => return format!("AX{}", other),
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
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Vec::new()
            } else {
                vec![trimmed.to_string()]
            }
        }
        _ => Vec::new(),
    }
}

/// Parses JSON output produced by the Windows UI Automation PowerShell collector
/// into an [`AXTreeSnapshot`] with `platform = "windows_uia"`.
pub fn parse_windows_uia_json(raw: &str) -> Result<AXTreeSnapshot, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Windows UIA returned empty output.".to_string());
    }

    let root: Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Failed to parse Windows UIA JSON: {}", e))?;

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

    // Windows PowerShell 5.1 ConvertTo-Json can collapse 1-element arrays into a single object.
    let raw_elements: Vec<&Value> = match root.get("elements") {
        Some(Value::Array(arr)) => arr.iter().collect(),
        Some(obj @ Value::Object(_)) => vec![obj],
        _ => Vec::new(),
    };

    let mut elements = Vec::with_capacity(raw_elements.len());
    for (fallback_idx, item) in raw_elements.into_iter().enumerate() {
        let index = item
            .get("index")
            .and_then(|v| v.as_u64())
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(fallback_idx);

        let role = normalize_uia_role(
            item.get("role")
                .or_else(|| item.get("control_type"))
                .and_then(|v| v.as_str())
                .unwrap_or(""),
        );

        let title = clean_opt_text(
            item.get("title")
                .or_else(|| item.get("name"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
        );
        let description = clean_opt_text(
            item.get("description")
                .or_else(|| item.get("help_text"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
        );

        let is_password = item
            .get("is_password")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let value = if is_password || role == "AXSecureTextField" {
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

    Ok(AXTreeSnapshot {
        app_name,
        bundle_id,
        pid,
        elements,
        truncated,
        platform: "windows_uia".to_string(),
        error,
    })
}

/// Parses JSON output produced by the Windows UI Automation action PowerShell script.
pub fn parse_windows_uia_action_json(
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
            message: "Windows UIA action returned empty output.".to_string(),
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
            message: format!("Failed to parse Windows UIA action JSON: {}", e),
        },
    }
}

/// Builds the PowerShell UI Automation tree-walk script (never uses reserved `$pid`; uses `$procId`).
#[allow(dead_code)]
pub fn build_uia_tree_script(max_depth: usize, max_elements: usize) -> String {
    format!(
        r#"
$ErrorActionPreference = 'Stop'
try {{
    Add-Type -AssemblyName UIAutomationClient | Out-Null
    Add-Type -AssemblyName UIAutomationTypes | Out-Null

    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focused) {{
        @{{ app_name = ''; bundle_id = $null; pid = $null; truncated = $false; elements = @(); error = 'No focused UI Automation element found' }} | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }}

    $procId = [int]$focused.Current.ProcessId
    $appName = ''
    try {{
        $procObj = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($null -ne $procObj) {{ $appName = [string]$procObj.ProcessName }}
    }} catch {{}}

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $winRoot = $focused
    while ($null -ne $winRoot) {{
        $parent = $null
        try {{ $parent = $walker.GetParent($winRoot) }} catch {{ break }}
        if ($null -eq $parent -or $parent.Equals([System.Windows.Automation.AutomationElement]::RootElement)) {{
            break
        }}
        $winRoot = $parent
    }}
    if ($null -eq $winRoot) {{ $winRoot = $focused }}

    $maxDepth = {max_depth}
    $maxElements = {max_elements}
    $elementsList = New-Object System.Collections.Generic.List[object]
    $truncated = $false

    $queue = New-Object System.Collections.Generic.Queue[object]
    $queue.Enqueue(@{{ el = $winRoot; depth = 0 }})

    $invokeId = [System.Windows.Automation.InvokePattern]::Pattern
    $selectId = [System.Windows.Automation.SelectionItemPattern]::Pattern
    $valueId = [System.Windows.Automation.ValuePattern]::Pattern

    while ($queue.Count -gt 0 -and -not $truncated) {{
        $node = $queue.Dequeue()
        $el = $node.el
        $depth = [int]$node.depth

        try {{
            $cur = $el.Current
            $rect = $cur.BoundingRectangle
            $w = [double]$rect.Width
            $h = [double]$rect.Height
            $x = [double]$rect.Left
            $y = [double]$rect.Top
            $validBounds = (-not $rect.IsEmpty) -and -not [double]::IsNaN($w) -and -not [double]::IsInfinity($w) -and ($w -gt 0) -and ($h -gt 0)

            if ($validBounds -and $depth -gt 0) {{
                $ct = [string]$cur.ControlType.ProgrammaticName
                $name = [string]$cur.Name
                $helpText = [string]$cur.HelpText
                $isPwd = [bool]$cur.IsPassword
                $isFocused = [bool]$cur.HasKeyboardFocus
                $actions = New-Object System.Collections.Generic.List[string]
                $valText = $null

                $patObj = $null
                if ($el.TryGetCurrentPattern($invokeId, [ref]$patObj)) {{
                    $actions.Add('Invoke')
                }}
                $patObj = $null
                if ($el.TryGetCurrentPattern($selectId, [ref]$patObj)) {{
                    $actions.Add('Select')
                }}
                $patObj = $null
                if (-not $isPwd -and $el.TryGetCurrentPattern($valueId, [ref]$patObj)) {{
                    try {{ $valText = [string]$patObj.Current.Value }} catch {{}}
                }}

                $hasLabel = (-not [string]::IsNullOrWhiteSpace($name)) -or (-not [string]::IsNullOrWhiteSpace($helpText)) -or (-not [string]::IsNullOrWhiteSpace($valText))
                $keep = ($actions.Count -gt 0) -or $isFocused -or ($ct -eq 'ControlType.Text' -and $hasLabel) -or ($ct -eq 'ControlType.Edit') -or ($ct -eq 'ControlType.Document') -or ($ct -eq 'ControlType.ComboBox') -or ($ct -eq 'ControlType.CheckBox') -or ($ct -eq 'ControlType.RadioButton') -or ($ct -eq 'ControlType.Hyperlink') -or ($ct -eq 'ControlType.TabItem') -or ($ct -eq 'ControlType.MenuItem') -or ($ct -eq 'ControlType.Button')

                if ($keep) {{
                    if ($elementsList.Count -ge $maxElements) {{
                        $truncated = $true
                        break
                    }}
                    $elementsList.Add(@{{
                        index = $elementsList.Count
                        control_type = $ct
                        name = $name
                        description = $helpText
                        value = $valText
                        is_password = $isPwd
                        x = [math]::Round($x, 1)
                        y = [math]::Round($y, 1)
                        width = [math]::Round($w, 1)
                        height = [math]::Round($h, 1)
                        actions = @($actions.ToArray())
                        focused = $isFocused
                    }})
                }}
            }}

            if ($depth -lt $maxDepth) {{
                $child = $walker.GetFirstChild($el)
                while ($null -ne $child) {{
                    $queue.Enqueue(@{{ el = $child; depth = ($depth + 1) }})
                    $child = $walker.GetNextSibling($child)
                }}
            }}
        }} catch {{
            continue
        }}
    }}

    @{{
        app_name = $appName
        bundle_id = $null
        pid = $procId
        truncated = $truncated
        elements = [object[]]$elementsList.ToArray()
        error = $null
    }} | ConvertTo-Json -Depth 6 -Compress
}} catch {{
    $errMsg = [string]$_.Exception.Message
    @{{ app_name = ''; bundle_id = $null; pid = $null; truncated = $false; elements = @(); error = $errMsg }} | ConvertTo-Json -Depth 5 -Compress
}}
"#,
        max_depth = max_depth,
        max_elements = max_elements
    )
}

/// Builds the PowerShell UI Automation action script supporting `InvokePattern` and
/// `SelectionItemPattern` without stealing focus. Target metadata is read from
/// `$env:AEIO_AX_TARGET_JSON` to avoid code injection from window/element titles.
#[allow(dead_code)]
pub fn build_uia_action_script() -> String {
    r#"
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName UIAutomationClient | Out-Null
    Add-Type -AssemblyName UIAutomationTypes | Out-Null

    $target = $env:AEIO_AX_TARGET_JSON | ConvertFrom-Json
    $procId = [int]$target.pid
    $maxDepth = [int]$target.max_depth
    $targetRole = [string]$target.role
    $targetTitle = if ($null -ne $target.title) { [string]$target.title } else { '' }
    $targetX = [double]$target.x
    $targetY = [double]$target.y
    $targetW = [double]$target.width
    $targetH = [double]$target.height
    $actionReq = ([string]$target.action).ToLowerInvariant()

    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
        $procId
    )
    $winRoot = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
        [System.Windows.Automation.TreeScope]::Children,
        $cond
    )
    if ($null -eq $winRoot) {
        @{ success = $false; message = "Could not locate window for pid $procId." } | ConvertTo-Json -Compress
        exit 0
    }

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $queue = New-Object System.Collections.Generic.Queue[object]
    $queue.Enqueue(@{ el = $winRoot; depth = 0 })

    $bestEl = $null
    $bestScore = [double]::MaxValue

    while ($queue.Count -gt 0) {
        $node = $queue.Dequeue()
        $el = $node.el
        $depth = [int]$node.depth

        try {
            $cur = $el.Current
            $rect = $cur.BoundingRectangle
            if (-not $rect.IsEmpty -and $rect.Width -gt 0 -and $rect.Height -gt 0 -and $depth -gt 0) {
                $name = [string]$cur.Name
                $ct = [string]$cur.ControlType.ProgrammaticName
                $shortCt = $ct -replace '^ControlType\.', ''
                $dist = [math]::Abs($rect.Left - $targetX) + [math]::Abs($rect.Top - $targetY) + [math]::Abs($rect.Width - $targetW) + [math]::Abs($rect.Height - $targetH)
                $nameMatch = ($targetTitle -eq '') -or ($name -eq $targetTitle)
                $roleNormMatch = ($targetRole -eq '') -or ($targetRole -like "*$shortCt*") -or ($targetRole -eq 'AXTextField' -and $shortCt -eq 'Edit') -or ($targetRole -eq 'AXTextArea' -and $shortCt -eq 'Document') -or ($targetRole -eq 'AXLink' -and $shortCt -eq 'Hyperlink') -or ($targetRole -eq 'AXTab' -and $shortCt -eq 'TabItem') -or ($targetRole -eq 'AXStaticText' -and $shortCt -eq 'Text')

                if ($nameMatch -and $roleNormMatch -and $dist -lt $bestScore) {
                    $bestScore = $dist
                    $bestEl = $el
                    if ($dist -le 2.0) { break }
                }
            }
            if ($depth -lt $maxDepth) {
                $child = $walker.GetFirstChild($el)
                while ($null -ne $child) {
                    $queue.Enqueue(@{ el = $child; depth = ($depth + 1) })
                    $child = $walker.GetNextSibling($child)
                }
            }
        } catch {
            continue
        }
    }

    if ($null -eq $bestEl -or $bestScore -gt 12.0) {
        @{ success = $false; message = 'Target UIA element could not be re-located; UI may have changed.' } | ConvertTo-Json -Compress
        exit 0
    }

    $invokeId = [System.Windows.Automation.InvokePattern]::Pattern
    $selectId = [System.Windows.Automation.SelectionItemPattern]::Pattern
    $preferSelect = ($actionReq -eq 'select') -or ($actionReq -eq 'selectionitem')
    $patObj = $null

    if ($preferSelect -and $bestEl.TryGetCurrentPattern($selectId, [ref]$patObj)) {
        $patObj.Select()
        @{ success = $true; message = 'Invoked SelectionItemPattern.Select()' } | ConvertTo-Json -Compress
        exit 0
    }
    if ($bestEl.TryGetCurrentPattern($invokeId, [ref]$patObj)) {
        $patObj.Invoke()
        @{ success = $true; message = 'Invoked InvokePattern.Invoke()' } | ConvertTo-Json -Compress
        exit 0
    }
    if ($bestEl.TryGetCurrentPattern($selectId, [ref]$patObj)) {
        $patObj.Select()
        @{ success = $true; message = 'Invoked SelectionItemPattern.Select()' } | ConvertTo-Json -Compress
        exit 0
    }

    @{ success = $false; message = 'Element supports neither InvokePattern nor SelectionItemPattern.' } | ConvertTo-Json -Compress
} catch {
    $errMsg = [string]$_.Exception.Message
    @{ success = $false; message = $errMsg } | ConvertTo-Json -Compress
}
"#
    .to_string()
}

#[cfg(target_os = "windows")]
fn run_powershell_with_timeout(
    script: &str,
    target_json: Option<&str>,
    timeout: std::time::Duration,
) -> Result<String, String> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(json) = target_json {
        cmd.env("AEIO_AX_TARGET_JSON", json);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn PowerShell for Windows UIA: {}", e))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_status)) => break,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Windows UIA PowerShell command timed out.".to_string());
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Failed waiting on Windows UIA PowerShell process: {}", e));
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
        return Err(format!("Windows UIA PowerShell error: {}", stderr.trim()));
    }
    Ok(stdout)
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_tree(max_depth: usize, max_elements: usize) -> AXTreeSnapshot {
    let script = build_uia_tree_script(max_depth, max_elements);
    match run_powershell_with_timeout(&script, None, std::time::Duration::from_secs(6)) {
        Ok(raw) => match parse_windows_uia_json(&raw) {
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
                    platform: "windows_uia".to_string(),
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
                platform: "windows_uia".to_string(),
                error: Some(err),
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn perform_windows_uia_action(element_index: usize, action_name: &str) -> AXActionResult {
    // Defense-in-depth safety checks before executing any OS UIA action.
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
    let script = build_uia_action_script();
    match run_powershell_with_timeout(&script, Some(&payload), std::time::Duration::from_secs(5)) {
        Ok(raw) => parse_windows_uia_action_json(&raw, element_index, action_name),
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
    fn test_parse_windows_uia_json_full_snapshot() {
        let sample = r#"{
            "app_name": "Notepad",
            "bundle_id": null,
            "pid": 4120,
            "truncated": true,
            "error": null,
            "elements": [
                {
                    "index": 0,
                    "control_type": "ControlType.Button",
                    "name": "Save",
                    "description": "Save document",
                    "value": null,
                    "is_password": false,
                    "x": 120.5,
                    "y": 40.0,
                    "width": 75.0,
                    "height": 28.0,
                    "actions": ["Invoke"],
                    "focused": false
                },
                {
                    "index": 1,
                    "control_type": "ControlType.Edit",
                    "name": "Password",
                    "description": null,
                    "value": "super-secret",
                    "is_password": true,
                    "x": 100.0,
                    "y": 90.0,
                    "width": 200.0,
                    "height": 24.0,
                    "actions": [],
                    "focused": true
                }
            ]
        }"#;

        let snap = parse_windows_uia_json(sample).unwrap();
        assert_eq!(snap.platform, "windows_uia");
        assert_eq!(snap.app_name, "Notepad");
        assert_eq!(snap.pid, Some(4120));
        assert!(snap.truncated);
        assert_eq!(snap.elements.len(), 2);
        assert_eq!(snap.elements[0].role, "AXButton");
        assert_eq!(snap.elements[0].title.as_deref(), Some("Save"));
        assert_eq!(snap.elements[0].actions, vec!["Invoke".to_string()]);
        // Password values must always be stripped.
        assert_eq!(snap.elements[1].role, "AXTextField");
        assert_eq!(snap.elements[1].value, None);
        assert!(snap.elements[1].focused);
    }

    #[test]
    fn test_parse_windows_uia_json_single_element_object_quirk() {
        let sample = r#"{
            "app_name": "Calc",
            "pid": 888,
            "truncated": false,
            "elements": {
                "control_type": "ControlType.TabItem",
                "name": "Standard",
                "x": 10, "y": 20, "width": 60, "height": 24,
                "actions": "Select",
                "focused": false
            }
        }"#;

        let snap = parse_windows_uia_json(sample).unwrap();
        assert_eq!(snap.elements.len(), 1);
        assert_eq!(snap.elements[0].role, "AXTab");
        assert_eq!(snap.elements[0].actions, vec!["Select".to_string()]);
    }

    #[test]
    fn test_parse_windows_uia_json_errors() {
        assert!(parse_windows_uia_json("   ").is_err());
        assert!(parse_windows_uia_json("{bad json").is_err());

        let err_snap = parse_windows_uia_json(
            r#"{"app_name":"","pid":null,"truncated":false,"elements":[],"error":"UIA denied"}"#,
        )
        .unwrap();
        assert_eq!(err_snap.platform, "windows_uia");
        assert_eq!(err_snap.error.as_deref(), Some("UIA denied"));
    }

    #[test]
    fn test_windows_uia_scripts_avoid_reserved_pid_and_focus_stealing() {
        let tree_script = build_uia_tree_script(6, 150);
        let action_script = build_uia_action_script();
        assert!(tree_script.contains("$procId"));
        assert!(!tree_script.to_lowercase().contains("$pid"));
        assert!(action_script.contains("$procId"));
        assert!(!action_script.to_lowercase().contains("$pid"));
        assert!(action_script.contains("InvokePattern"));
        assert!(action_script.contains("SelectionItemPattern"));
        assert!(!action_script.contains("SetFocus("));
        assert!(!action_script.contains("SetForegroundWindow"));
    }
}
