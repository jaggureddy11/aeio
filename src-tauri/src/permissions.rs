use serde::{Deserialize, Serialize};

/// Snapshot of OS-level permissions required for Aeio desktop computer-use.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PermissionStatus {
    pub screen_recording: bool,
    pub accessibility: bool,
    pub microphone: bool,
    pub platform: String,
    pub note: Option<String>,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

/// Checks current screen recording, accessibility, and microphone permissions safely without blocking.
pub fn check_permissions() -> PermissionStatus {
    #[cfg(target_os = "macos")]
    {
        let screen_recording = unsafe { CGPreflightScreenCaptureAccess() };
        let accessibility = unsafe { AXIsProcessTrusted() };
        // Avoid spawning slow/blocking subprocesses or probing TCC.db directly.
        // AVFoundation microphone authorization is handled asynchronously by the WebView / OS prompt.
        let microphone = false;
        let note = Some(
            "Screen Recording and Accessibility are probed natively via CoreGraphics/ApplicationServices. Microphone access is requested at runtime by AVFoundation/WebView; verify in System Settings > Privacy & Security > Microphone if capture is muted."
                .to_string(),
        );
        PermissionStatus {
            screen_recording,
            accessibility,
            microphone,
            platform: "macos".to_string(),
            note,
        }
    }

    #[cfg(target_os = "windows")]
    {
        PermissionStatus {
            screen_recording: true,
            accessibility: true,
            microphone: true,
            platform: "windows".to_string(),
            note: Some(
                "Windows desktop capture and UI input do not require explicit preflight grants; check Settings > Privacy > Microphone if audio capture is blocked."
                    .to_string(),
            ),
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        PermissionStatus {
            screen_recording: true,
            accessibility: true,
            microphone: true,
            platform: std::env::consts::OS.to_string(),
            note: Some(
                "Linux permission enforcement depends on display server (X11/Wayland) and portal grants."
                    .to_string(),
            ),
        }
    }
}

/// Requests a specific OS permission: `"screen_recording"`, `"accessibility"`, or `"microphone"`.
/// Returns `Ok(true)` if granted immediately, or `Ok(false)` if the user must approve in System Settings.
pub fn request_permission(kind: &str) -> Result<bool, String> {
    let normalized = kind.trim().to_lowercase();
    match normalized.as_str() {
        "screen_recording" | "accessibility" | "microphone" => {}
        _ => {
            return Err(format!(
                "Unsupported permission kind '{}'. Expected one of: screen_recording, accessibility, microphone.",
                kind
            ));
        }
    }

    #[cfg(target_os = "macos")]
    {
        match normalized.as_str() {
            "screen_recording" => {
                let granted = unsafe { CGRequestScreenCaptureAccess() };
                if !granted {
                    let _ = std::process::Command::new("open")
                        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
                        .spawn();
                }
                Ok(granted)
            }
            "accessibility" => {
                let granted = unsafe { AXIsProcessTrusted() };
                if !granted {
                    let _ = std::process::Command::new("open")
                        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
                        .spawn();
                }
                Ok(granted)
            }
            "microphone" => {
                let _ = std::process::Command::new("open")
                    .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
                    .spawn();
                Ok(false)
            }
            _ => unreachable!(),
        }
    }

    #[cfg(target_os = "windows")]
    {
        if normalized == "microphone" {
            let _ = std::process::Command::new("cmd")
                .args(["/c", "start", "", "ms-settings:privacy-microphone"])
                .spawn();
        }
        Ok(true)
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Ok(true)
    }
}

/// Individual check entry within an offline [`ReadinessReport`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReadinessCheck {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

/// Offline self-check report summarizing OS permissions, safety state, and capture availability.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReadinessReport {
    pub ready: bool,
    pub platform: String,
    pub checks: Vec<ReadinessCheck>,
    pub problems: Vec<String>,
    pub generated_at_ms: i64,
}

fn assemble_readiness_report(
    perms: PermissionStatus,
    kill_switch_clear: bool,
    session_mode: crate::session::SessionMode,
    capture_source_count: usize,
    generated_at_ms: i64,
) -> ReadinessReport {
    let session_ready = session_mode != crate::session::SessionMode::Halted;
    let has_capture_source = capture_source_count > 0;

    let checks = vec![
        ReadinessCheck {
            name: "screen_recording".to_string(),
            ok: perms.screen_recording,
            detail: if perms.screen_recording {
                "Granted".to_string()
            } else {
                "Screen Recording permission is not granted.".to_string()
            },
        },
        ReadinessCheck {
            name: "accessibility".to_string(),
            ok: perms.accessibility,
            detail: if perms.accessibility {
                "Granted".to_string()
            } else {
                "Accessibility permission is not granted.".to_string()
            },
        },
        ReadinessCheck {
            name: "microphone".to_string(),
            ok: perms.microphone,
            detail: if perms.microphone {
                "Granted".to_string()
            } else {
                "Advisory: microphone access is not pre-verified; voice input may require OS approval in System Settings.".to_string()
            },
        },
        ReadinessCheck {
            name: "kill_switch_clear".to_string(),
            ok: kill_switch_clear,
            detail: if kill_switch_clear {
                "Clear".to_string()
            } else {
                "Emergency kill switch is currently active.".to_string()
            },
        },
        ReadinessCheck {
            name: "session_ready".to_string(),
            ok: session_ready,
            detail: if session_ready {
                format!("Session mode is {:?}.", session_mode)
            } else {
                "Skydive session is currently halted.".to_string()
            },
        },
        ReadinessCheck {
            name: "capture_sources".to_string(),
            ok: has_capture_source,
            detail: if has_capture_source {
                format!("{} display(s) available.", capture_source_count)
            } else {
                "No capture sources detected.".to_string()
            },
        },
    ];

    let mut problems = Vec::new();
    if !perms.screen_recording {
        problems.push("Screen Recording permission is not granted.".to_string());
    }
    if !perms.accessibility {
        problems.push("Accessibility permission is not granted.".to_string());
    }
    if !kill_switch_clear {
        problems.push("Emergency kill switch is currently active.".to_string());
    }
    if !session_ready {
        problems.push("Skydive session is currently halted.".to_string());
    }
    if !has_capture_source {
        problems.push("No displays or capture sources detected.".to_string());
    }

    let ready = perms.screen_recording && perms.accessibility && kill_switch_clear && session_ready;

    ReadinessReport {
        ready,
        platform: perms.platform,
        checks,
        problems,
        generated_at_ms,
    }
}

/// Builds a strictly offline readiness report without making network calls or reading secrets.
pub fn build_readiness_report() -> ReadinessReport {
    let perms = check_permissions();
    let kill_switch_clear = !crate::safety::kill_switch::is_halt_active();
    let session = crate::session::get_session_state();
    let capture_source_count = crate::capture::list_capture_sources(None).len();
    let generated_at_ms = chrono::Utc::now().timestamp_millis();

    assemble_readiness_report(
        perms,
        kill_switch_clear,
        session.mode,
        capture_source_count,
        generated_at_ms,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_check_permissions_returns_valid_platform() {
        let status = check_permissions();
        assert!(!status.platform.is_empty());
        assert_eq!(status.platform, std::env::consts::OS);
        assert!(status.note.is_some());
    }

    #[test]
    fn test_request_permission_rejects_unknown_kind() {
        let res = request_permission("bluetooth_admin");
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("Unsupported permission kind"));
    }

    #[test]
    fn test_permission_status_serializes_expected_fields() {
        let status = PermissionStatus {
            screen_recording: true,
            accessibility: false,
            microphone: true,
            platform: "macos".to_string(),
            note: None,
        };
        let v = serde_json::to_value(&status).unwrap();
        assert_eq!(v["screen_recording"], true);
        assert_eq!(v["accessibility"], false);
        assert_eq!(v["microphone"], true);
        assert_eq!(v["platform"], "macos");
    }

    #[test]
    fn test_build_readiness_report_shape_and_offline_safety() {
        let report = build_readiness_report();
        assert_eq!(report.platform, std::env::consts::OS);
        assert!(report.generated_at_ms > 0);
        let names: Vec<&str> = report.checks.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "screen_recording",
                "accessibility",
                "microphone",
                "kill_switch_clear",
                "session_ready",
                "capture_sources",
            ]
        );
    }

    #[test]
    fn test_assemble_readiness_report_blocking_vs_advisory() {
        let all_blocking_ok = assemble_readiness_report(
            PermissionStatus {
                screen_recording: true,
                accessibility: true,
                microphone: false, // advisory only
                platform: "macos".to_string(),
                note: None,
            },
            true,
            crate::session::SessionMode::Idle,
            1,
            1_700_000_000_000,
        );
        assert!(all_blocking_ok.ready);
        assert!(all_blocking_ok.problems.is_empty());
        let mic = all_blocking_ok
            .checks
            .iter()
            .find(|c| c.name == "microphone")
            .unwrap();
        assert!(!mic.ok);
        assert!(mic.detail.contains("Advisory"));

        let blocked = assemble_readiness_report(
            PermissionStatus {
                screen_recording: true,
                accessibility: false,
                microphone: true,
                platform: "macos".to_string(),
                note: None,
            },
            false,
            crate::session::SessionMode::Halted,
            0,
            1_700_000_000_001,
        );
        assert!(!blocked.ready);
        assert_eq!(blocked.problems.len(), 4);
    }
}
