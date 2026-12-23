mod accounts;
mod auth;
mod commands;
mod oss;
mod store;
mod transfer;
mod types;

use tauri::Manager;

/// 闪退排查用日志的目录：macOS 写 ~/Library/Logs，Windows 写 %LOCALAPPDATA%\oss-browser
fn panic_log_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join("Library/Logs"))
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("LOCALAPPDATA").map(|dir| std::path::PathBuf::from(dir).join("oss-browser"))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Some(std::env::temp_dir())
    }
}

fn install_panic_log() {
    std::panic::set_hook(Box::new(|info| {
        use std::io::Write;
        let Some(dir) = panic_log_dir() else { return };
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("oss-browser.log");
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(file, "[{}] {info}", chrono::Local::now().format("%F %T"));
        }
    }));
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Windows 没有 macOS 的 Dock，关窗隐藏后靠托盘图标找回主窗口
#[cfg(target_os = "windows")]
fn install_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 OSS Browser", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    TrayIconBuilder::with_id("main-tray")
        .icon(app.default_window_icon().expect("缺少应用图标").clone())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn run() {
    install_panic_log();
    tauri::Builder::default()
        // 单实例：第二次双击图标不再开新窗口，而是把已有窗口拉到前台（须第一个注册）
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // OSSB_DATA_DIR 用于隔离测试，默认仍写系统应用数据目录
            let dir = std::env::var_os("OSSB_DATA_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| {
                    app.path()
                        .app_data_dir()
                        .expect("无法确定应用数据目录")
                });
            std::fs::create_dir_all(&dir).ok();

            let state = transfer::AppState::new(app.handle().clone(), dir);
            app.manage(state.clone());

            #[cfg(target_os = "macos")]
            if let Ok(menu) = tauri::menu::Menu::default(app.handle()) {
                let _ = app.set_menu(menu);
            }
            #[cfg(target_os = "windows")]
            install_tray(app)?;

            state.resume_pending();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::accounts_list,
            commands::login,
            commands::account_remove,
            commands::buckets_list,
            commands::objects_list,
            commands::object_meta,
            commands::folder_create,
            commands::objects_delete,
            commands::object_rename,
            commands::object_backup,
            commands::objects_copy,
            commands::share_info,
            commands::open_url,
            commands::object_text,
            commands::transfers_list,
            commands::upload_paths,
            commands::download_objects,
            commands::transfer_pause,
            commands::transfer_resume,
            commands::transfer_cancel,
            commands::transfer_remove,
            commands::transfers_clear_finished,
            commands::settings_get,
            commands::settings_save,
            commands::bookmarks_list,
            commands::bookmark_add,
            commands::bookmark_remove,
            commands::bookmark_rename,
            commands::bookmark_set_group,
            commands::groups_list,
            commands::group_create,
            commands::group_rename,
            commands::group_delete,
            commands::app_info,
            commands::default_download_dir,
            commands::reveal,
            commands::drag_out,
            commands::now,
        ])
        // 关闭窗口（红点 / ⌘W / Windows 的 ×）只隐藏，不退出应用；退出走 ⌘Q 或 Windows 托盘菜单
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
            ) {
                app.state::<std::sync::Arc<transfer::AppState>>().flush_persist();
            }
            // 点 Dock 图标时把隐藏的窗口叫回来（Windows 由托盘图标负责）
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows, ..
            } = event
            {
                if !has_visible_windows {
                    show_main_window(app);
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
