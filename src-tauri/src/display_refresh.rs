//! Android display refresh requests from the workspace.

#[cfg(all(target_os = "android", debug_assertions))]
use tauri::Manager;

const UNAVAILABLE: &str = "Display refresh is unavailable.";

#[cfg(all(target_os = "android", debug_assertions))]
struct DisplayRefresh(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(all(target_os = "android", debug_assertions))]
#[derive(serde::Deserialize)]
struct Availability {
    available: bool,
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DisplayUpdate {
    Scroll,
    Clean,
    Region {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    },
}

#[cfg(all(target_os = "android", debug_assertions))]
pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("display-refresh")
        .invoke_handler(|invoke| {
            invoke.resolver.reject(UNAVAILABLE);
            true
        })
        .setup(|app, api| {
            app.manage(DisplayRefresh(api.register_android_plugin(
                "com.frangonf.shitty",
                "DisplayRefreshPlugin",
            )?));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn display_refresh_available(window: tauri::WebviewWindow) -> bool {
    if window.label() != "main" {
        return false;
    }
    #[cfg(all(target_os = "android", debug_assertions))]
    return window
        .state::<DisplayRefresh>()
        .0
        .run_mobile_plugin_async::<Availability>("available", ())
        .await
        .is_ok_and(|availability| availability.available);
    #[cfg(not(all(target_os = "android", debug_assertions)))]
    false
}

#[tauri::command]
pub async fn refresh_display(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err(UNAVAILABLE.to_owned());
    }
    #[cfg(all(target_os = "android", debug_assertions))]
    return window
        .state::<DisplayRefresh>()
        .0
        .run_mobile_plugin_async("refresh", ())
        .await
        .map_err(|_| "Could not request display refresh.".to_owned());
    #[cfg(not(all(target_os = "android", debug_assertions)))]
    Err(UNAVAILABLE.to_owned())
}

#[tauri::command]
pub async fn update_display(
    window: tauri::WebviewWindow,
    update: DisplayUpdate,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(UNAVAILABLE.to_owned());
    }
    #[cfg(all(target_os = "android", debug_assertions))]
    return window
        .state::<DisplayRefresh>()
        .0
        .run_mobile_plugin_async("update", update)
        .await
        .map_err(|_| UNAVAILABLE.to_owned());
    #[cfg(not(all(target_os = "android", debug_assertions)))]
    {
        let _ = update;
        Err(UNAVAILABLE.to_owned())
    }
}
