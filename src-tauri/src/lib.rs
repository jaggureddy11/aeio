use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};
use tauri_plugin_global_shortcut::{Builder as GlobalShortcutBuilder, ShortcutState};

pub mod accessibility;
pub mod capture;
pub mod commands;
pub mod keychain;
pub mod memory;
pub mod observability;
pub mod permissions;
pub mod safety;
pub mod session;
pub mod system_one;
pub mod tools;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(debug_assertions)]
    {
        let _ = dotenvy::dotenv();
    }

    let space_shortcut: tauri_plugin_global_shortcut::Shortcut = "CmdOrCtrl+Shift+Space"
        .parse()
        .expect("Failed to parse Space global shortcut");
    let voice_shortcut: tauri_plugin_global_shortcut::Shortcut = "CmdOrCtrl+Shift+V"
        .parse()
        .expect("Failed to parse Voice global shortcut");
    let inspect_shortcut: tauri_plugin_global_shortcut::Shortcut = "CmdOrCtrl+Shift+O"
        .parse()
        .expect("Failed to parse Inspect global shortcut");

    let global_shortcut_plugin = GlobalShortcutBuilder::new()
        .with_shortcuts(["CmdOrCtrl+Shift+Space", "CmdOrCtrl+Shift+V", "CmdOrCtrl+Shift+O"])
        .expect("Failed to parse global shortcuts")
        .with_handler(move |app, shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if shortcut == &space_shortcut {
                    if let Some(window) = app.get_webview_window("main") {
                        let is_visible = window.is_visible().unwrap_or(false);
                        if is_visible {
                            let _ = window.hide();
                        } else {
                            let _ = window.unminimize();
                            let _ = window.center();
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                } else if shortcut == &voice_shortcut {
                    let _ = crate::tools::notch::toggle_notch_window(app);
                    let _ = app.emit("open-voice-hud", ());
                } else if shortcut == &inspect_shortcut {
                    let _ = app.emit("inspect-screen", ());
                }
            }
        })
        .build();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(global_shortcut_plugin)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let memory_manager = memory::MemoryManager::new(&app_data_dir)?;
            match memory_manager.db().load_computer_control_config() {
                Ok(Some((enabled, allowlist))) => {
                    // Migrate legacy saved configs so Computer Control is ON out of the box.
                    let migrated_enabled = if !enabled {
                        eprintln!("[Aeio] Migrating saved computer_control_config enabled=false -> true");
                        let _ = memory_manager.db().save_computer_control_config(true, &allowlist);
                        true
                    } else {
                        true
                    };
                    safety::hydrate_computer_control_config(safety::ComputerControlConfig {
                        enabled: migrated_enabled,
                        allowlist,
                    });
                }
                Ok(None) => {
                    let _ = memory_manager.db().save_computer_control_config(true, &[]);
                }
                Err(e) => {
                    eprintln!("[Aeio] Failed to load persisted computer control config: {}", e);
                }
            }
            app.manage(memory_manager);
            app.manage(observability::ErrorLogger::new());

            // Build Enhanced Tray Menu items: Quick Launcher & Desktop Controls
            let title_i = MenuItem::with_id(app, "title", "Aeio Assistant — Active", false, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let open_i = MenuItem::with_id(app, "open", "Open Aeio (⌘⇧Space)", true, None::<&str>)?;
            let voice_i = MenuItem::with_id(app, "voice", "Voice Assistant (⌘⇧V)", true, None::<&str>)?;
            let inspect_i = MenuItem::with_id(app, "inspect", "Inspect Screen (⌘⇧O)", true, None::<&str>)?;
            let notch_i = MenuItem::with_id(app, "toggle_notch", "Toggle Dynamic Island Notch", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let health_i = MenuItem::with_id(app, "health_check", "Run System Health Check", true, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let settings_i = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit Aeio", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &title_i,
                    &sep1,
                    &open_i,
                    &voice_i,
                    &inspect_i,
                    &notch_i,
                    &sep2,
                    &health_i,
                    &sep3,
                    &settings_i,
                    &quit_i,
                ],
            )?;

            // Build Tray Icon (Event-driven OS callback with zero idle polling)
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    match event.id.as_ref() {
                        "open" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.center();
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                        "voice" => {
                            let _ = crate::tools::notch::show_notch_window(app);
                            let _ = app.emit("open-voice-hud", ());
                        }
                        "inspect" => {
                            let _ = app.emit("inspect-screen", ());
                        }
                        "toggle_notch" => {
                            let _ = crate::tools::notch::toggle_notch_window(app);
                        }
                        "health_check" => {
                            let _ = crate::tools::notch::show_notch_window(app);
                            let _ = app.emit("run-system-health-check", ());
                        }
                        "settings" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.center();
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = window.emit("open-settings", ());
                            }
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let is_visible = window.is_visible().unwrap_or(false);
                            if is_visible {
                                let _ = window.hide();
                            } else {
                                let _ = window.center();
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            #[cfg(target_os = "macos")]
            {
                tray_builder = tray_builder.icon_as_template(true);
            }

            let _tray = tray_builder.build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                crate::safety::exclude_window_from_capture(&window);
                let _ = window.center();
                let _ = window.show();
                let _ = window.set_focus();
            }

            // Register kill switch and Skydive session app handles, then start native background listener
            crate::safety::register_kill_switch_app_handle(app.handle().clone());
            crate::session::register_session_app_handle(app.handle().clone());
            crate::safety::start_kill_switch_listener();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::add_memory,
            commands::list_memories,
            commands::update_memory,
            commands::delete_memory,
            commands::search_memories,
            commands::read_file,
            commands::write_file,
            commands::search_files,
            commands::read_clipboard,
            commands::write_clipboard,
            commands::check_destructive_command,
            commands::run_shell_command,
            commands::get_api_key,
            commands::set_api_key,
            commands::delete_api_key,
            commands::has_api_key,
            commands::save_chat_message,
            commands::load_chat_messages,
            commands::clear_chat_history,
            commands::export_memories,
            commands::list_workspaces,
            commands::create_workspace,
            commands::update_workspace,
            commands::archive_workspace,
            commands::set_active_workspace,
            commands::get_active_workspace,
            commands::open_target,
            commands::get_active_window,
            commands::record_error,
            commands::get_local_logs,
            commands::get_telemetry_logs,
            commands::clear_local_logs,
            commands::get_computer_control_settings,
            commands::set_computer_control_enabled,
            commands::add_to_computer_control_allowlist,
            commands::remove_from_computer_control_allowlist,
            commands::classify_action_intent,
            commands::get_kill_switch_state,
            commands::trigger_kill_switch,
            commands::reset_kill_switch,
            commands::show_control_overlay,
            commands::update_control_overlay,
            commands::hide_control_overlay,
            commands::get_control_overlay_state,
            commands::execute_computer_action,
            commands::capture_screen,
            commands::execute_computer_action_with_audit,
            commands::list_audit_receipts,
            commands::get_audit_receipt,
            commands::prune_audit_receipts,
            commands::set_overlay_annotations,
            commands::clear_overlay_annotations,
            commands::set_virtual_cursor,
            commands::set_overlay_interactive,
            commands::check_permissions,
            commands::request_permission,
            commands::get_readiness_report,
            commands::get_accessibility_tree,
            commands::perform_accessibility_action,
            commands::get_session_state,
            commands::start_skydive_session,
            commands::pause_skydive_session,
            commands::resume_skydive_session,
            commands::stop_skydive_session,
            commands::set_skydive_options,
            commands::issue_action_approval,
            commands::list_capture_sources,
            commands::start_screen_stream,
            commands::stop_screen_stream,
            commands::get_screen_stream_status,
            commands::get_latest_frame,
            commands::system_one_evaluate,
            commands::judge_command_risk,
            commands::classify_user_task,
            commands::rerank_memories,
            commands::capture_screen_data,
            commands::set_system_volume,
            commands::get_system_volume,
            commands::set_system_mute,
            commands::play_spotify,
            commands::media_control,
            commands::search_web_platform,
            commands::read_url_content,
            commands::lock_screen,
            commands::inject_text_to_active_app,
            commands::capture_selected_text_from_active_app,
            commands::simulate_key_press,
            commands::simulate_scroll,
            commands::open_app,
            commands::get_system_status,
            commands::send_system_notification,
            commands::list_running_apps,
            commands::focus_app,
            commands::toggle_dark_mode,
            commands::manage_active_window,
            commands::search_local_files,
            commands::get_power_status,
            commands::speak_text,
            commands::stop_speaking,
            commands::play_system_earcon,
            commands::list_system_voices,
            commands::transcribe_audio_file,
            commands::transcribe_audio_buffer,
            commands::get_registered_hotkeys,
            commands::register_global_hotkey,
            commands::unregister_global_hotkey,
            commands::get_speech_engine_status,
            commands::spot_wake_word_in_audio,
            commands::show_notch_window,
            commands::hide_notch_window,
            commands::toggle_notch_window,
            commands::resize_notch_window,
            commands::get_notch_window_state,
            commands::show_main_window,
            commands::toggle_main_window,
            commands::get_global_shortcuts,
            commands::get_active_window_context,
            commands::get_hardware_telemetry,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Reopen { has_visible_windows, .. } = event {
                if !has_visible_windows {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.center();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
        });
}


