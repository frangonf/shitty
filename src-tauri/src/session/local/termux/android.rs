use super::{Driver, Grid, HELPER, SessionError, Termux};
use std::time::Duration;
use tauri::Manager;
use zeroize::Zeroizing;

struct AndroidTermux(tauri::plugin::PluginHandle<tauri::Wry>);

pub(crate) fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("termux")
        .invoke_handler(|invoke| {
            invoke.resolver.reject("Termux launch is native.");
            true
        })
        .setup(|app, api| {
            app.manage(AndroidTermux(
                api.register_android_plugin("com.frangonf.shitty", "TermuxPlugin")?,
            ));
            Ok(())
        })
        .build()
}

pub(crate) async fn driver(app: tauri::AppHandle, grid: Grid) -> Result<impl Driver, String> {
    // Don't bind a socket while Android is displaying a permission prompt.
    let allowed: bool = tokio::time::timeout(
        Duration::from_secs(90),
        app.state::<AndroidTermux>()
            .0
            .run_mobile_plugin_async("authorize", ()),
    )
    .await
    .map_err(|_| "Termux permission request expired. Try again.")?
    .map_err(|_| "Install and open Termux with RUN_COMMAND support first.")?;
    if !allowed {
        return Err("Allow Shitty to run commands in Termux in Android app permissions.".into());
    }
    Ok(Termux {
        grid,
        launch: move |config: Zeroizing<String>| async move {
            app.state::<AndroidTermux>()
                .0
                .run_mobile_plugin_async(
                    "launch",
                    serde_json::json!({ "helper": HELPER, "config": config.as_str() }),
                )
                .await
                .map_err(|_| SessionError::new("Could not launch Termux. Check app permissions."))
        },
    })
}
