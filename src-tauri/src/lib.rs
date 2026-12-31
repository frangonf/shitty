//! shitty — a mobile-first SSH terminal.
//!
//! Rust owns VT emulation, mode-aware input, SSH transport and terminal
//! effects. Each Ghostty terminal lives on a dedicated actor thread; the web
//! frontend only renders versioned binary snapshots and never parses escape
//! bytes. See `docs/ADR-0001-architecture.md` for the full decision record.

mod agent;
pub mod blocks;
mod display_refresh;
pub mod engine;
pub mod key_store;
mod netbird;
pub mod osc;
mod potty;
mod provision;
mod server_bookmarks;
mod server_profiles;
pub mod session;
mod session_indicator;
pub mod ssh;

use blocks::SemanticUpdate;
use engine::display::TerminalDisplay;
use engine::ghostty::{KeyInput, MouseInput};
use engine::snapshot::Snapshot;
use session::{SessionEvent, SessionManager, SessionStatus};
use ssh::known_hosts::KnownHosts;
use ssh::session::ConnectOptions;
use tauri::Manager;

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppInfo {
    pub name: &'static str,
    pub focus: &'static str,
}

pub fn app_info() -> AppInfo {
    AppInfo {
        name: "shitty",
        focus: "ssh-terminal",
    }
}

#[cfg(test)]
mod tests {
    use tauri::ipc::{InvokeResponseBody, IpcResponse};

    use super::*;

    #[test]
    fn demo_snapshot_uses_raw_binary_ipc() {
        let body = demo_snapshot().body().unwrap();
        assert!(matches!(body, InvokeResponseBody::Raw(_)));
    }
}

#[tauri::command]
fn app_info_cmd() -> AppInfo {
    app_info()
}

/// Synthetic snapshot for the disconnected screen and plain renderer demos.
/// Returns the binary format documented in `engine::snapshot`; the frontend
/// decodes it with a mirrored decoder.
#[tauri::command]
fn demo_snapshot() -> tauri::ipc::Response {
    tauri::ipc::Response::new(Snapshot::demo().encode())
}

#[tauri::command]
fn session_local_kind() -> Option<&'static str> {
    if cfg!(target_os = "android") {
        Some("termux")
    } else {
        cfg!(any(target_os = "linux", target_os = "macos")).then_some("desktop")
    }
}

#[tauri::command]
async fn session_local_start(
    grid: session::Grid,
    display: Option<TerminalDisplay>,
    events: tauri::ipc::Channel<SessionEvent>,
    manager: tauri::State<'_, SessionManager>,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "android"))]
    {
        grid.validate().map_err(|error| error.to_string())?;
        #[cfg(target_os = "android")]
        let driver = session::local::termux::driver(app.clone(), grid).await?;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        let driver = session::local::Desktop::new(grid).await?;
        let (id, receiver) = manager
            .start_local(grid, display.unwrap_or_default(), driver)
            .await
            .map_err(|error| error.to_string())?;
        forward_session_events(app, id, receiver, events);
        Ok(id)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "android")))]
    {
        let _ = (grid, display, events, manager, app);
        Err("Local sessions are unavailable on this platform.".into())
    }
}

#[tauri::command]
async fn session_connect(
    workspace: Option<String>,
    transport: Option<crate::ssh::session::Transport>,
    options: ConnectOptions,
    display: Option<TerminalDisplay>,
    events: tauri::ipc::Channel<SessionEvent>,
    manager: tauri::State<'_, SessionManager>,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    // Saved keys are unlocked inside the session, after host-key verification.
    let unlock_app = app.clone();
    let unlock: ssh::session::SavedKeyUnlock = std::sync::Arc::new(move |id, destination| {
        let app = unlock_app.clone();
        Box::pin(async move {
            app.state::<key_store::KeyStore>()
                .unlock(id, destination)
                .await
        })
    });
    let (session_id, receiver) = manager
        .connect_workspace(
            options,
            Some(unlock),
            workspace,
            transport.unwrap_or_default(),
            display.unwrap_or_default(),
        )
        .await
        .map_err(|error| error.to_string())?;
    forward_session_events(app, session_id, receiver, events);
    Ok(session_id)
}

fn forward_session_events(
    app: tauri::AppHandle,
    session_id: u64,
    mut receiver: tokio::sync::mpsc::Receiver<SessionEvent>,
    events: tauri::ipc::Channel<SessionEvent>,
) {
    tauri::async_runtime::spawn(async move {
        let mut active = false;
        while let Some(event) = receiver.recv().await {
            if let SessionEvent::Status { status } = &event {
                let connected = *status == SessionStatus::Connected;
                if active != connected {
                    active = connected;
                    session_indicator::set_active(&app, session_id, active).await;
                }
            }
            if matches!(event, SessionEvent::LongCommandFinished) {
                session_indicator::report(&app, session_id, session_indicator::Notice::Command);
                continue;
            }
            if events.send(event).is_err() {
                break;
            }
        }
        if active {
            session_indicator::set_active(&app, session_id, false).await;
        }
    });
}

#[tauri::command]
async fn session_frame(
    session_id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<tauri::ipc::Response, String> {
    manager
        .frame(session_id)
        .await
        .map(tauri::ipc::Response::new)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_graphics(
    session_id: u64,
    enabled: bool,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .graphics(session_id, enabled)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_image(
    session_id: u64,
    image_id: u32,
    generation: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<tauri::ipc::Response, String> {
    let generation = generation
        .parse::<u64>()
        .map_err(|_| "Invalid image generation.")?;
    manager
        .image(session_id, image_id, generation)
        .await
        .map(|rgba| tauri::ipc::Response::new(rgba.to_vec()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_ui_snapshot(
    after: Option<u64>,
    session_id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<SemanticUpdate, String> {
    manager
        .ui_update(session_id, after)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_key(
    session_id: u64,
    input: KeyInput,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .key(session_id, input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_text(
    session_id: u64,
    text: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .text(session_id, text)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_paste(
    session_id: u64,
    text: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .paste(session_id, text)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_reuse_command(
    session_id: u64,
    text: String,
    clear_draft: bool,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .reuse_command(session_id, text, clear_draft)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_display(
    session_id: u64,
    display: TerminalDisplay,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .display(session_id, display)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_focus(
    session_id: u64,
    focused: bool,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .focus(session_id, focused)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_scroll(
    session_id: u64,
    delta_rows: i32,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .scroll(session_id, delta_rows)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_scroll_bottom(
    session_id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .scroll_to_bottom(session_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_mouse(
    session_id: u64,
    input: MouseInput,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .mouse(session_id, input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_resize(
    session_id: u64,
    rows: u16,
    cols: u16,
    cell_width: u32,
    cell_height: u32,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .resize(session_id, rows, cols, cell_width, cell_height)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_host_key_decision(
    session_id: u64,
    accept: bool,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .decide_host_key(session_id, accept)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_disconnect(
    session_id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    manager
        .disconnect(session_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn key_share(id: String, store: tauri::State<'_, key_store::KeyStore>) -> Result<(), String> {
    key_store::validate_id(&id)?;
    store
        .call("sharePublicKey", serde_json::json!({"id":id}))
        .await
}

#[tauri::command]
async fn key_store_list(
    store: tauri::State<'_, key_store::KeyStore>,
) -> Result<key_store::KeyListing, String> {
    store.list().await
}

#[tauri::command]
async fn key_store_save(
    request: key_store::SaveKeyRequest,
    store: tauri::State<'_, key_store::KeyStore>,
) -> Result<key_store::SavedKey, String> {
    store.save(request).await
}

#[tauri::command]
async fn key_store_delete(
    id: String,
    store: tauri::State<'_, key_store::KeyStore>,
) -> Result<(), String> {
    store.delete(id).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(key_store::init());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(session_indicator::init())
        .plugin(session::local::termux::init());
    #[cfg(all(target_os = "android", debug_assertions))]
    let builder = builder.plugin(display_refresh::init());
    builder
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let known_hosts_path = data_dir.join("known-hosts.json");
            let known_hosts = KnownHosts::load(&known_hosts_path)?;
            app.manage(agent::Agents::default());
            app.manage(SessionManager::new(known_hosts, Some(known_hosts_path)));
            app.manage(std::sync::Arc::new(server_bookmarks::BookmarkStore::new(
                data_dir.join("server-bookmarks.json"),
            )));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            potty::potty_jobs,
            potty::potty_result,
            agent::agent_open,
            agent::agent_action,
            app_info_cmd,
            server_bookmarks::server_bookmarks,
            server_bookmarks::server_bookmarks_update,
            netbird::netbird_status,
            netbird::netbird_vault_status,
            netbird::netbird_save,
            netbird::netbird_reconnect,
            netbird::netbird_forget,
            netbird::netbird_peers,
            netbird::netbird_join,
            netbird::netbird_leave,
            server_profiles::server_vault_status,
            server_profiles::server_vault_unlock,
            server_profiles::server_vault_lock,
            server_profiles::server_vault_reset,
            server_profiles::server_profile_save,
            server_profiles::server_profile_delete,
            server_profiles::session_connect_profile,
            key_store::key_generate,
            key_store::key_rename,
            key_share,
            provision::install_public_key,
            key_store_list,
            key_store_save,
            key_store_delete,
            demo_snapshot,
            ssh::forwarding::session_forward_start,
            ssh::forwarding::session_forward_list,
            ssh::forwarding::session_forward_stop,
            ssh::manager::terminate_workspace,
            display_refresh::display_refresh_available,
            display_refresh::refresh_display,
            display_refresh::update_display,
            session_local_kind,
            session_local_start,
            session_connect,
            session_indicator::session_minimize,
            session_indicator::share_result,
            session_frame,
            session_graphics,
            session_image,
            session_ui_snapshot,
            session_key,
            session_text,
            session_paste,
            session_reuse_command,
            session_focus,
            session_display,
            session_scroll,
            session_scroll_bottom,
            session_mouse,
            session_resize,
            session_host_key_decision,
            session_disconnect
        ])
        .run(tauri::generate_context!())
        .expect("error while running shitty");
}
