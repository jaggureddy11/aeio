use tauri::State;
use crate::memory::{Memory, MemoryManager, SavedChatMessage, SearchResult, Workspace};
use crate::tools::{self, FileMatch, ShellOutput};

#[tauri::command]
pub fn ping() -> &'static str {
    "pong"
}

// Workspace Commands (Tier 4: Project-scoped workspaces)
#[tauri::command]
pub fn list_workspaces(
    state: State<MemoryManager>,
    include_archived: Option<bool>,
) -> Result<Vec<Workspace>, String> {
    state.db().list_workspaces(include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn create_workspace(
    state: State<MemoryManager>,
    name: String,
    icon: Option<String>,
    description: Option<String>,
) -> Result<Workspace, String> {
    state.db().create_workspace(&name, icon.as_deref(), description.as_deref())
}

#[tauri::command]
pub fn update_workspace(
    state: State<MemoryManager>,
    id: String,
    name: String,
    icon: Option<String>,
    description: Option<String>,
) -> Result<Workspace, String> {
    state.db().update_workspace(&id, &name, icon.as_deref(), description.as_deref())
}

#[tauri::command]
pub fn archive_workspace(
    state: State<MemoryManager>,
    id: String,
    archived: bool,
) -> Result<(), String> {
    state.db().archive_workspace(&id, archived)
}

#[tauri::command]
pub fn set_active_workspace(
    state: State<MemoryManager>,
    id: String,
) -> Result<(), String> {
    state.db().set_active_workspace(&id)
}

#[tauri::command]
pub fn get_active_workspace(
    state: State<MemoryManager>,
) -> Result<Workspace, String> {
    state.db().get_active_workspace()
}

// Memory Commands
#[tauri::command]
pub fn add_memory(
    state: State<MemoryManager>,
    content: String,
    category: String,
    workspace_id: Option<String>,
) -> Result<Memory, String> {
    state.db().add_memory(&content, &category, workspace_id.as_deref(), None)
}

#[tauri::command]
pub fn list_memories(
    state: State<MemoryManager>,
    category: Option<String>,
    workspace_id: Option<String>,
) -> Result<Vec<Memory>, String> {
    state.db().list_memories(category.as_deref(), workspace_id.as_deref())
}

#[tauri::command]
pub fn update_memory(
    state: State<MemoryManager>,
    id: String,
    content: String,
    category: String,
    workspace_id: Option<String>,
) -> Result<Memory, String> {
    state.db().update_memory(&id, &content, &category, workspace_id.as_deref())
}

#[tauri::command]
pub fn delete_memory(state: State<MemoryManager>, id: String) -> Result<bool, String> {
    state.db().delete_memory(&id)
}

#[tauri::command]
pub fn search_memories(
    state: State<MemoryManager>,
    query: String,
    workspace_id: Option<String>,
    cross_workspace: Option<bool>,
    limit: Option<usize>,
) -> Result<Vec<SearchResult>, String> {
    state.db().search_memories(
        &query,
        workspace_id.as_deref(),
        cross_workspace.unwrap_or(false),
        limit.unwrap_or(10),
    )
}

#[tauri::command]
pub fn export_memories(
    state: State<MemoryManager>,
    format: String,
    workspace_id: Option<String>,
) -> Result<String, String> {
    state.db().export_memories(&format, workspace_id.as_deref())
}

// Chat Persistence Commands (Tier 0 & Tier 4: Scoped to workspace)
#[tauri::command]
pub fn save_chat_message(
    state: State<MemoryManager>,
    message: SavedChatMessage,
) -> Result<(), String> {
    state.db().save_chat_message(&message)
}

#[tauri::command]
pub fn load_chat_messages(
    state: State<MemoryManager>,
    workspace_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<SavedChatMessage>, String> {
    state.db().load_chat_messages(workspace_id.as_deref(), limit.unwrap_or(100))
}

#[tauri::command]
pub fn clear_chat_history(
    state: State<MemoryManager>,
    workspace_id: Option<String>,
) -> Result<(), String> {
    state.db().clear_chat_history(workspace_id.as_deref())
}

// Tool Commands
#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    tools::read_file(&path)
}

#[tauri::command]
pub fn write_file(path: String, content: String) -> Result<String, String> {
    tools::write_file(&path, &content)
}

#[tauri::command]
pub fn search_files(dir: String, query: String) -> Result<Vec<FileMatch>, String> {
    tools::search_files(&dir, &query)
}

#[tauri::command]
pub fn read_clipboard() -> Result<String, String> {
    tools::read_clipboard()
}

#[tauri::command]
pub fn write_clipboard(text: String) -> Result<(), String> {
    tools::write_clipboard(&text)
}

#[tauri::command]
pub fn check_destructive_command(command: String) -> bool {
    tools::is_destructive_command(&command)
}

#[tauri::command]
pub fn run_shell_command(command: String, cwd: Option<String>) -> Result<ShellOutput, String> {
    tools::run_shell_command(&command, cwd.as_deref())
}

#[tauri::command]
pub fn open_target(target: String) -> Result<String, String> {
    tools::open_target(&target)
}

#[tauri::command]
pub fn get_active_window() -> Result<tools::ActiveWindowInfo, String> {
    tools::get_active_window()
}

// Secure Keychain Commands (Tier 0 & Tier 2: BYOK via OS Keychain)
#[tauri::command]
pub fn get_api_key(target: String) -> Result<String, String> {
    crate::keychain::get_api_key(&target)
}

#[tauri::command]
pub fn set_api_key(target: String, key: String) -> Result<(), String> {
    crate::keychain::set_api_key(&target, &key)
}

#[tauri::command]
pub fn delete_api_key(target: String) -> Result<bool, String> {
    crate::keychain::delete_api_key(&target)
}

#[tauri::command]
pub fn has_api_key(target: String) -> bool {
    crate::keychain::has_api_key(&target)
}

// Observability & Diagnostics Commands (Phase 4: Privacy-safe local error logging & opt-in telemetry)
#[tauri::command]
pub fn record_error(
    state: State<crate::observability::ErrorLogger>,
    error_name: String,
    message: String,
    stack: Option<String>,
    opt_in: bool,
    model_name: Option<String>,
) -> Result<Option<crate::observability::TelemetryPayload>, String> {
    state.record_error(&error_name, &message, stack.as_deref(), opt_in, model_name.as_deref())
}

#[tauri::command]
pub fn get_local_logs(
    state: State<crate::observability::ErrorLogger>,
) -> Result<String, String> {
    state.read_logs()
}

#[tauri::command]
pub fn get_telemetry_logs(
    state: State<crate::observability::ErrorLogger>,
) -> Result<String, String> {
    state.read_outbound_logs()
}

#[tauri::command]
pub fn clear_local_logs(
    state: State<crate::observability::ErrorLogger>,
) -> Result<(), String> {
    state.clear_logs()
}

// Computer Control Safety Commands (Phase 1-2: Allowlist & Risk Classification only)
#[tauri::command]
pub fn get_computer_control_settings() -> crate::safety::ComputerControlConfig {
    crate::safety::get_config()
}

#[tauri::command]
pub fn set_computer_control_enabled(
    state: State<MemoryManager>,
    enabled: bool,
) -> Result<(), String> {
    crate::safety::set_master_toggle(enabled);
    let snapshot = crate::safety::get_config_snapshot();
    state
        .db()
        .save_computer_control_config(snapshot.enabled, &snapshot.allowlist)
}

#[tauri::command]
pub fn add_to_computer_control_allowlist(
    state: State<MemoryManager>,
    bundle_id: String,
) -> Result<crate::safety::BundleValidationResult, String> {
    let validation = crate::safety::add_bundle_to_allowlist(&bundle_id)?;
    let snapshot = crate::safety::get_config_snapshot();
    state
        .db()
        .save_computer_control_config(snapshot.enabled, &snapshot.allowlist)?;
    Ok(validation)
}

#[tauri::command]
pub fn remove_from_computer_control_allowlist(
    state: State<MemoryManager>,
    bundle_id: String,
) -> Result<(), String> {
    crate::safety::remove_bundle_from_allowlist(&bundle_id);
    let snapshot = crate::safety::get_config_snapshot();
    state
        .db()
        .save_computer_control_config(snapshot.enabled, &snapshot.allowlist)
}

#[tauri::command]
pub fn classify_action_intent(
    intent: crate::safety::ActionIntent,
) -> Result<crate::safety::RiskLevel, String> {
    Ok(crate::safety::classify_action_risk(&intent))
}

// Kill Switch Commands (Phase 3: Emergency Stop)
#[tauri::command]
pub fn get_kill_switch_state() -> bool {
    crate::safety::is_halt_triggered()
}

#[tauri::command]
pub fn trigger_kill_switch(reason: Option<String>) -> Result<(), String> {
    crate::safety::trigger_kill_switch(&reason.unwrap_or_else(|| "Manual trigger from UI".to_string()));
    Ok(())
}

#[tauri::command]
pub fn reset_kill_switch() -> Result<(), String> {
    crate::safety::reset_kill_switch();
    Ok(())
}

// Active Overlay HUD Commands (Phase 4: Visible Active-Control HUD)
#[tauri::command]
pub fn show_control_overlay(
    app: tauri::AppHandle,
    target_app_name: String,
    target_app_bundle_id: String,
    declared_intent: String,
    current_step: u32,
    total_steps: u32,
) -> Result<crate::safety::ControlOverlayState, String> {
    Ok(crate::safety::show_overlay(
        Some(&app),
        &target_app_name,
        &target_app_bundle_id,
        &declared_intent,
        current_step,
        total_steps,
    ))
}

#[tauri::command]
pub fn update_control_overlay(
    app: tauri::AppHandle,
    target_app_name: Option<String>,
    declared_intent: Option<String>,
    current_step: Option<u32>,
    total_steps: Option<u32>,
) -> Result<crate::safety::ControlOverlayState, String> {
    Ok(crate::safety::update_overlay(
        Some(&app),
        target_app_name,
        declared_intent,
        current_step,
        total_steps,
    ))
}

#[tauri::command]
pub fn hide_control_overlay(
    app: tauri::AppHandle,
) -> Result<crate::safety::ControlOverlayState, String> {
    Ok(crate::safety::hide_overlay(Some(&app)))
}

#[tauri::command]
pub fn get_control_overlay_state() -> Result<crate::safety::ControlOverlayState, String> {
    Ok(crate::safety::get_overlay_state())
}

// Native Input Simulation Commands (Phase 5: In-process native driver via enigo)
#[tauri::command]
pub fn execute_computer_action(
    app: tauri::AppHandle,
    request: crate::safety::SimulatedActionRequest,
) -> Result<crate::safety::ActionResult, String> {
    crate::safety::execute_guarded_action(Some(&app), &request)
}

fn resolve_path_with_existing_ancestor(path: &std::path::Path) -> Result<std::path::PathBuf, String> {
    if let Ok(canon) = std::fs::canonicalize(path) {
        return Ok(canon);
    }
    if std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err("Dangling symlink is not allowed in screenshot output path.".to_string());
    }

    let mut suffix: Vec<std::ffi::OsString> = Vec::new();
    let mut cursor = path;
    while !cursor.exists() {
        if let Some(name) = cursor.file_name() {
            suffix.push(name.to_os_string());
        } else {
            return Err("Invalid screenshot output path.".to_string());
        }
        match cursor.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => cursor = parent,
            _ => return Err("Screenshot output path parent directory does not exist.".to_string()),
        }
    }

    let mut resolved = std::fs::canonicalize(cursor)
        .map_err(|e| format!("Failed to canonicalize screenshot parent directory: {}", e))?;
    for part in suffix.into_iter().rev() {
        resolved.push(part);
    }
    Ok(resolved)
}

fn validate_capture_screen_path(
    output_path: &str,
    allowed_roots: &[std::path::PathBuf],
) -> Result<std::path::PathBuf, String> {
    let trimmed = output_path.trim();
    if trimmed.is_empty() {
        return Err("Screenshot output path cannot be empty.".to_string());
    }
    let path = std::path::Path::new(trimmed);
    if path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Path traversal ('..') is not allowed in screenshot output path.".to_string());
    }
    let is_png = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("png"))
        .unwrap_or(false);
    if !is_png {
        return Err("Screenshot output path must end with '.png'.".to_string());
    }

    let resolved = resolve_path_with_existing_ancestor(path)?;
    let in_allowed_root = allowed_roots.iter().any(|root| {
        let canon_root = std::fs::canonicalize(root).unwrap_or_else(|_| root.clone());
        resolved.starts_with(&canon_root)
    });
    if !in_allowed_root {
        return Err(
            "Screenshot output path must be inside the system temp directory or app data directory."
                .to_string(),
        );
    }

    Ok(resolved)
}

#[tauri::command]
pub fn capture_screen(app: tauri::AppHandle, output_path: String) -> Result<String, String> {
    use tauri::Manager;
    let mut allowed_roots = vec![std::env::temp_dir()];
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        allowed_roots.push(app_data_dir);
    }
    let validated = validate_capture_screen_path(&output_path, &allowed_roots)?;
    let (bytes, _, _) = crate::capture::capture_masked_png_bytes()?;
    if let Some(parent) = validated.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create screenshot directory: {}", e))?;
    }
    std::fs::write(&validated, &bytes)
        .map_err(|e| format!("Failed to write masked screenshot: {}", e))?;
    Ok(validated.to_string_lossy().to_string())
}

#[tauri::command]
pub fn capture_screen_data() -> Result<crate::tools::os_automation::ScreenData, String> {
    crate::tools::os_automation::capture_screen_data()
}

// Visual Audit Trail Commands (Phase 6: Full Visual Audit Trail & Immutable Receipts)
#[tauri::command]
pub fn execute_computer_action_with_audit(
    app: tauri::AppHandle,
    request: crate::safety::SimulatedActionRequest,
    session_id: String,
    window_title: Option<String>,
    grounding: Option<crate::safety::AuditGrounding>,
) -> Result<crate::safety::AuditReceipt, String> {
    crate::safety::execute_action_with_visual_audit(
        Some(&app),
        &request,
        &session_id,
        window_title,
        grounding,
    )
}

#[tauri::command]
pub fn list_audit_receipts(
    app: tauri::AppHandle,
    limit: Option<usize>,
) -> Result<Vec<crate::safety::AuditReceipt>, String> {
    let audit_dir = crate::safety::get_audit_dir(Some(&app));
    crate::safety::list_audit_receipts(&audit_dir, limit)
}

#[tauri::command]
pub fn get_audit_receipt(
    app: tauri::AppHandle,
    audit_id: String,
) -> Result<crate::safety::AuditReceipt, String> {
    let audit_dir = crate::safety::get_audit_dir(Some(&app));
    crate::safety::get_audit_receipt(&audit_dir, &audit_id)
}

#[tauri::command]
pub fn prune_audit_receipts(
    app: tauri::AppHandle,
    max_keep: usize,
) -> Result<usize, String> {
    let audit_dir = crate::safety::get_audit_dir(Some(&app));
    crate::safety::prune_audit_receipts(&audit_dir, max_keep)
}

// Overlay Annotations & Virtual Cursor Commands (Skydive Visual Guidance Layer)
#[tauri::command]
pub fn set_overlay_annotations(
    app: tauri::AppHandle,
    annotations: Vec<crate::safety::OverlayAnnotation>,
) -> Result<crate::safety::OverlayAnnotationsPayload, String> {
    Ok(crate::safety::set_overlay_annotations(Some(&app), annotations))
}

#[tauri::command]
pub fn clear_overlay_annotations(
    app: tauri::AppHandle,
) -> Result<crate::safety::OverlayAnnotationsPayload, String> {
    Ok(crate::safety::clear_overlay_annotations(Some(&app)))
}

#[tauri::command]
pub fn set_virtual_cursor(
    app: tauri::AppHandle,
    cursor: crate::safety::VirtualCursorState,
) -> Result<crate::safety::OverlayAnnotationsPayload, String> {
    Ok(crate::safety::set_virtual_cursor(Some(&app), cursor))
}

#[tauri::command]
pub fn set_overlay_interactive(
    app: tauri::AppHandle,
    interactive: bool,
) -> Result<crate::safety::OverlayAnnotationsPayload, String> {
    crate::safety::set_overlay_interactive(Some(&app), interactive)
}

// OS Permissions Preflight Commands
#[tauri::command]
pub fn check_permissions() -> crate::permissions::PermissionStatus {
    crate::permissions::check_permissions()
}

#[tauri::command]
pub fn request_permission(kind: String) -> Result<bool, String> {
    crate::permissions::request_permission(&kind)
}

#[tauri::command]
pub fn get_readiness_report() -> crate::permissions::ReadinessReport {
    crate::permissions::build_readiness_report()
}

// Native OS Accessibility Tree Grounding & Actions Commands
#[tauri::command]
pub fn get_accessibility_tree(
    max_depth: Option<usize>,
    max_elements: Option<usize>,
) -> crate::accessibility::AXTreeSnapshot {
    crate::accessibility::get_accessibility_tree(max_depth, max_elements)
}

#[tauri::command]
pub fn perform_accessibility_action(
    element_index: usize,
    action: Option<String>,
) -> crate::accessibility::AXActionResult {
    crate::accessibility::perform_accessibility_action(
        element_index,
        action.as_deref().unwrap_or("AXPress"),
    )
}

// Skydive Real-Time Session State Machine Commands
#[tauri::command]
pub fn get_session_state() -> crate::session::SkydiveSessionState {
    crate::session::get_session_state()
}

#[tauri::command]
pub fn start_skydive_session(
    app: tauri::AppHandle,
    active_task: Option<String>,
    execution_mode: Option<crate::session::ExecutionMode>,
    speed_mode: Option<crate::session::SpeedMode>,
    user_override_enabled: Option<bool>,
) -> crate::session::SkydiveSessionState {
    crate::session::start_session(
        Some(&app),
        active_task,
        execution_mode,
        speed_mode,
        user_override_enabled,
    )
}

#[tauri::command]
pub fn pause_skydive_session(
    app: tauri::AppHandle,
    reason: Option<String>,
) -> crate::session::SkydiveSessionState {
    crate::session::pause_session(Some(&app), reason)
}

#[tauri::command]
pub fn resume_skydive_session(
    app: tauri::AppHandle,
) -> Result<crate::session::SkydiveSessionState, String> {
    crate::session::resume_session(Some(&app))
}

#[tauri::command]
pub fn stop_skydive_session(
    app: tauri::AppHandle,
    halt: Option<bool>,
    reason: Option<String>,
) -> crate::session::SkydiveSessionState {
    crate::session::stop_session(Some(&app), halt.unwrap_or(false), reason)
}

#[tauri::command]
pub fn set_skydive_options(
    app: tauri::AppHandle,
    execution_mode: Option<crate::session::ExecutionMode>,
    speed_mode: Option<crate::session::SpeedMode>,
    user_override_enabled: Option<bool>,
) -> crate::session::SkydiveSessionState {
    crate::session::set_options(Some(&app), execution_mode, speed_mode, user_override_enabled)
}

#[tauri::command]
pub fn issue_action_approval(action_digest: String) -> String {
    crate::session::issue_action_approval(&action_digest)
}

// Ephemeral Live Screen Stream Commands
#[tauri::command]
pub fn list_capture_sources(app: tauri::AppHandle) -> Vec<crate::capture::CaptureSource> {
    crate::capture::list_capture_sources(Some(&app))
}

#[tauri::command]
pub fn start_screen_stream(
    app: tauri::AppHandle,
    fps: Option<f32>,
    max_frames: Option<usize>,
    diff_threshold: Option<f32>,
) -> crate::capture::ScreenStreamStatus {
    crate::capture::start_screen_stream(Some(app), fps, max_frames, diff_threshold)
}

#[tauri::command]
pub fn stop_screen_stream() -> crate::capture::ScreenStreamStatus {
    crate::capture::stop_screen_stream()
}

#[tauri::command]
pub fn get_screen_stream_status() -> crate::capture::ScreenStreamStatus {
    crate::capture::get_screen_stream_status()
}

#[tauri::command]
pub fn get_latest_frame() -> Option<crate::capture::EphemeralFrame> {
    crate::capture::get_latest_frame()
}

// System One Decision Engine Commands (Native Rust Backend)
#[tauri::command]
pub fn system_one_evaluate(
    request: crate::system_one::SystemOneRequest,
) -> Result<crate::system_one::SystemOneResponse, String> {
    let engine = crate::system_one::SystemOneEngine::new();
    Ok(engine.evaluate(&request))
}

#[tauri::command]
pub fn judge_command_risk(
    command: String,
) -> Result<crate::system_one::CommandSafetyVerdict, String> {
    Ok(crate::system_one::judge_command_risk(&command))
}

#[tauri::command]
pub fn classify_user_task(
    prompt: String,
) -> Result<crate::system_one::TaskIntentVerdict, String> {
    Ok(crate::system_one::classify_user_task(&prompt))
}

#[tauri::command]
pub fn rerank_memories(
    state: State<MemoryManager>,
    query: String,
    workspace_id: Option<String>,
    cross_workspace: Option<bool>,
    limit: Option<usize>,
) -> Result<Vec<crate::system_one::RerankedMemoryResult>, String> {
    let raw_results = state.db().search_memories(
        &query,
        workspace_id.as_deref(),
        cross_workspace.unwrap_or(false),
        limit.unwrap_or(15),
    )?;
    Ok(crate::system_one::rerank_memories(&query, raw_results))
}

// Voice & OS Automation Commands (Phase 1 & 3: JARVIS-style OS controls)
#[tauri::command]
pub fn set_system_volume(level: u8) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::set_system_volume(level)
}

#[tauri::command]
pub fn get_system_volume() -> Result<crate::tools::VolumeStatus, String> {
    crate::tools::get_system_volume()
}

#[tauri::command]
pub fn set_system_mute(mute: bool) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::set_system_mute(mute)
}

#[tauri::command]
pub fn play_spotify(query: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::play_spotify(&query)
}

#[tauri::command]
pub fn media_control(action: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::media_control(&action)
}

#[tauri::command]
pub fn search_web_platform(query: String, platform: String, app: Option<String>) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::search_web_platform(&query, &platform, app.as_deref())
}

#[tauri::command]
pub fn read_url_content(url: String, max_chars: Option<usize>) -> Result<crate::tools::UrlContentResult, String> {
    crate::tools::read_url_content(&url, max_chars)
}

#[tauri::command]
pub fn lock_screen() -> Result<crate::tools::AutomationResult, String> {
    crate::tools::lock_screen()
}

#[tauri::command]
pub fn inject_text_to_active_app(text: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::inject_text_to_active_app(&text)
}

#[tauri::command]
pub fn capture_selected_text_from_active_app() -> Result<String, String> {
    crate::tools::capture_selected_text_from_active_app()
}

#[tauri::command]
pub fn simulate_key_press(key: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::simulate_key_press(&key)
}

#[tauri::command]
pub fn simulate_scroll(direction: String, amount: Option<u32>) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::simulate_scroll(&direction, amount.unwrap_or(6))
}

#[tauri::command]
pub fn open_app(name: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::open_app(&name)
}

#[tauri::command]
pub fn get_system_status() -> Result<crate::tools::SystemStatusInfo, String> {
    crate::tools::get_system_status()
}

#[tauri::command]
pub fn send_system_notification(title: String, message: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::send_system_notification(&title, &message)
}

#[tauri::command]
pub fn list_running_apps() -> Result<Vec<String>, String> {
    crate::tools::list_running_apps()
}

#[tauri::command]
pub fn focus_app(name: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::focus_app(&name)
}

#[tauri::command]
pub fn toggle_dark_mode() -> Result<crate::tools::AutomationResult, String> {
    crate::tools::toggle_dark_mode()
}

#[tauri::command]
pub fn manage_active_window(action: String) -> Result<crate::tools::AutomationResult, String> {
    crate::tools::manage_active_window(&action)
}

#[tauri::command]
pub fn search_local_files(query: String, limit: Option<usize>) -> Result<Vec<crate::tools::FileSearchResult>, String> {
    crate::tools::search_local_files(&query, limit)
}

#[tauri::command]
pub fn get_power_status() -> Result<crate::tools::PowerStatusInfo, String> {
    crate::tools::get_power_status()
}

// Native Speech & Audio Commands
#[tauri::command]
pub fn speak_text(
    text: String,
    voice: Option<String>,
    rate: Option<u32>,
) -> Result<crate::tools::voice::VoiceOutputResult, String> {
    crate::tools::voice::speak_text(&text, voice, rate)
}

#[tauri::command]
pub fn stop_speaking() -> Result<(), String> {
    crate::tools::voice::stop_speaking()
}

#[tauri::command]
pub fn play_system_earcon(kind: String) -> Result<(), String> {
    crate::tools::voice::play_system_earcon(&kind)
}

#[tauri::command]
pub fn list_system_voices() -> Result<Vec<crate::tools::voice::VoiceProfile>, String> {
    crate::tools::voice::list_system_voices()
}

// Audio Transcription & Speech-to-Text
#[tauri::command]
pub fn transcribe_audio_file(
    file_path: String,
    model: Option<String>,
) -> Result<crate::tools::voice::TranscriptionResult, String> {
    crate::tools::voice::transcribe_audio_file(&file_path, model)
}

#[tauri::command]
pub fn transcribe_audio_buffer(
    audio_base64: String,
    format: Option<String>,
) -> Result<crate::tools::voice::TranscriptionResult, String> {
    crate::tools::voice::transcribe_audio_buffer(&audio_base64, format)
}

// Global System Hotkey Management
#[tauri::command]
pub fn get_registered_hotkeys() -> Result<Vec<crate::tools::voice::GlobalHotkeyStatus>, String> {
    Ok(crate::tools::voice::get_default_global_hotkeys())
}

#[tauri::command]
pub fn register_global_hotkey(app: tauri::AppHandle, hotkey: String) -> Result<bool, String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcut = hotkey
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .map_err(|e| format!("Invalid shortcut format '{}': {}", hotkey, e))?;
    app.global_shortcut()
        .register(shortcut)
        .map_err(|e| format!("Failed to register global hotkey '{}': {}", hotkey, e))?;
    Ok(true)
}

#[tauri::command]
pub fn unregister_global_hotkey(app: tauri::AppHandle, hotkey: String) -> Result<bool, String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcut = hotkey
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .map_err(|e| format!("Invalid shortcut format '{}': {}", hotkey, e))?;
    app.global_shortcut()
        .unregister(shortcut)
        .map_err(|e| format!("Failed to unregister global hotkey '{}': {}", hotkey, e))?;
    Ok(true)
}

#[tauri::command]
pub fn get_speech_engine_status() -> Result<crate::tools::voice::SpeechEngineStatus, String> {
    Ok(crate::tools::voice::get_speech_engine_status())
}

#[tauri::command]
pub fn spot_wake_word_in_audio(
    audio_base64: String,
    format: Option<String>,
) -> Result<crate::tools::voice::WakeWordSpotResult, String> {
    crate::tools::voice::spot_wake_word_in_audio(&audio_base64, format)
}

// Dedicated Ambient Dynamic Island / Notch Window Commands
#[tauri::command]
pub fn show_notch_window(app: tauri::AppHandle) -> Result<bool, String> {
    crate::tools::notch::show_notch_window(&app)
}

#[tauri::command]
pub fn hide_notch_window(app: tauri::AppHandle) -> Result<bool, String> {
    crate::tools::notch::hide_notch_window(&app)
}

#[tauri::command]
pub fn toggle_notch_window(app: tauri::AppHandle) -> Result<bool, String> {
    crate::tools::notch::toggle_notch_window(&app)
}

#[tauri::command]
pub fn resize_notch_window(app: tauri::AppHandle, width: u32, height: u32) -> Result<bool, String> {
    crate::tools::notch::resize_notch_window(&app, width, height)
}

#[tauri::command]
pub fn get_notch_window_state() -> Result<crate::tools::notch::NotchWindowState, String> {
    crate::tools::notch::get_notch_window_state()
}

// Dedicated Main App Window Commands
#[tauri::command]
pub fn show_main_window(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
        Ok(true)
    } else {
        Err("Main window not found".to_string())
    }
}

#[tauri::command]
pub fn toggle_main_window(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let is_visible = window.is_visible().unwrap_or(false);
        if is_visible {
            let _ = window.hide();
            Ok(false)
        } else {
            let _ = window.unminimize();
            let _ = window.center();
            let _ = window.show();
            let _ = window.set_focus();
            Ok(true)
        }
    } else {
        Err("Main window not found".to_string())
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct GlobalShortcutInfo {
    pub shortcut: String,
    pub action: String,
    pub description: String,
}

#[tauri::command]
pub fn get_global_shortcuts() -> Vec<GlobalShortcutInfo> {
    vec![
        GlobalShortcutInfo {
            shortcut: "CmdOrCtrl+Shift+Space".to_string(),
            action: "toggle_main_window".to_string(),
            description: "Summon or hide the main Aeio assistant window".to_string(),
        },
        GlobalShortcutInfo {
            shortcut: "CmdOrCtrl+Shift+V".to_string(),
            action: "toggle_voice_notch".to_string(),
            description: "Toggle Dynamic Island Notch and Voice HUD".to_string(),
        },
        GlobalShortcutInfo {
            shortcut: "CmdOrCtrl+Shift+O".to_string(),
            action: "inspect_screen".to_string(),
            description: "Inspect active screen and capture visual context".to_string(),
        },
    ]
}

#[tauri::command]
pub fn get_active_window_context() -> Result<crate::tools::WindowContextInfo, String> {
    crate::tools::get_active_window_context()
}

#[tauri::command]
pub fn get_hardware_telemetry() -> Result<crate::tools::HardwareTelemetryInfo, String> {
    crate::tools::get_hardware_telemetry()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_capture_screen_path_allows_temp_and_blocks_outside() {
        let temp_dir = std::env::temp_dir();
        let allowed = vec![temp_dir.clone()];

        let ok_path = temp_dir.join("aeio_capture_test_allowed.png");
        let validated = validate_capture_screen_path(ok_path.to_str().unwrap(), &allowed);
        assert!(validated.is_ok());

        let outside = validate_capture_screen_path("/etc/aeio_capture_test.png", &allowed);
        assert!(outside.is_err());

        let traversal = validate_capture_screen_path(
            &format!("{}/../outside.png", temp_dir.display()),
            &allowed,
        );
        assert!(traversal.is_err());

        let non_png = validate_capture_screen_path(
            temp_dir.join("aeio_capture_test.txt").to_str().unwrap(),
            &allowed,
        );
        assert!(non_png.is_err());

        #[cfg(unix)]
        {
            let link_path = temp_dir.join(format!("aeio_dangling_link_{}.png", std::process::id()));
            let _ = std::fs::remove_file(&link_path);
            let _ = std::os::unix::fs::symlink("/etc/aeio_nonexistent_symlink_target.png", &link_path);
            let res = validate_capture_screen_path(link_path.to_str().unwrap(), &allowed);
            let _ = std::fs::remove_file(&link_path);
            assert!(res.is_err());
        }
    }
}

