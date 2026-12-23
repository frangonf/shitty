//! Native session actions and Android foreground-service updates.

#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
struct AndroidIndicator(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("session-indicator")
        .invoke_handler(|invoke| {
            invoke
                .resolver
                .reject("Session indicator updates are native.");
            true
        })
        .setup(|app, api| {
            app.manage(AndroidIndicator(api.register_android_plugin(
                "com.frangonf.shitty",
                "SessionIndicatorPlugin",
            )?));
            Ok(())
        })
        .build()
}

pub async fn set_active(app: &tauri::AppHandle, session_id: u64, active: bool) {
    #[cfg(target_os = "android")]
    {
        let _result: Result<(), _> = app
            .state::<AndroidIndicator>()
            .0
            .run_mobile_plugin_async(
                "setActive",
                serde_json::json!({ "sessionId": session_id, "active": active }),
            )
            .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = (app, session_id, active);
}

#[tauri::command]
pub async fn session_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "android")]
    return window
        .state::<AndroidIndicator>()
        .0
        .run_mobile_plugin_async("minimize", ())
        .await
        .map_err(|_| "Could not minimize the app.".to_owned());

    #[cfg(not(target_os = "android"))]
    window
        .minimize()
        .map_err(|_| "Could not minimize the app.".to_owned())
}

#[tauri::command]
pub async fn share_result(window: tauri::WebviewWindow, text: String) -> Result<(), String> {
    if text.len() > 128 * 1024 {
        return Err("Result exceeds 128 KiB. Copy a smaller selection.".to_owned());
    }
    #[cfg(target_os = "android")]
    return window
        .state::<AndroidIndicator>()
        .0
        .run_mobile_plugin_async("shareResult", serde_json::json!({"text":text}))
        .await
        .map_err(|_| "Could not share this result.".to_owned());
    #[cfg(not(target_os = "android"))]
    {
        let _ = window;
        Err("Sharing requires Android.".to_owned())
    }
}

/// Only these event names can reach the background status message.
#[derive(Clone, Copy, serde::Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Notice {
    Command,
    Agent,
    Question,
}

pub fn report(app: &tauri::AppHandle, session_id: u64, notice: Notice) {
    #[cfg(target_os = "android")]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _result: Result<(), _> = app
                .state::<AndroidIndicator>()
                .0
                .run_mobile_plugin_async(
                    "reportActivity",
                    serde_json::json!({"sessionId":session_id,"notice":notice}),
                )
                .await;
        });
    }
    #[cfg(not(target_os = "android"))]
    let _ = (app, session_id, notice);
}
