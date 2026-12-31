//! Saved profile addresses are public to the unlocked UI. Credentials resolve only in Rust.
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::{
    key_store::{KeyStore, SaveKeyRequest, prepare_key, validate_id},
    ssh::session::{Authentication, ConnectOptions},
};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    available: bool,
    exists: bool,
    unlocked: bool,
    profiles: Vec<Profile>,
    keys: Vec<VaultKey>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultKey {
    public_key: Option<String>,
    id: String,
    name: String,
    fingerprint: String,
    needs_passphrase: Option<bool>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    id: String,
    name: String,
    host: String,
    port: u16,
    username: String,
    authentication: PublicAuthentication,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum PublicAuthentication {
    Password {
        saved: bool,
    },
    Key {
        key_id: String,
        needs_passphrase: bool,
        saved: bool,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileRequest {
    id: Option<String>,
    name: String,
    host: String,
    port: u16,
    username: String,
    authentication: CredentialRequest,
}

#[derive(Deserialize, Serialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct CredentialRequest {
    #[serde(rename = "type")]
    method: Method,
    key_id: Option<String>,
    secret: Option<String>,
    remember: bool,
    keep: bool,
}

#[derive(Deserialize, Serialize, Zeroize)]
#[serde(rename_all = "camelCase")]
enum Method {
    Password,
    Key,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionGrid {
    cols: u16,
    rows: u16,
    cell_width: u32,
    cell_height: u32,
    #[serde(default)]
    graphics: bool,
}

impl ConnectionGrid {
    fn options(self, host: String, port: u16, username: String) -> ConnectOptions {
        ConnectOptions {
            host,
            port,
            username,
            cols: self.cols,
            rows: self.rows,
            cell_width: self.cell_width,
            cell_height: self.cell_height,
            graphics: self.graphics,
            authentication: Authentication::Deferred,
        }
    }
}

fn validate_secret(secret: Option<&str>) -> Result<(), String> {
    if secret.is_some_and(|value| value.len() > 64 * 1024) {
        return Err("The password or passphrase is too long.".into());
    }
    Ok(())
}

impl ProfileRequest {
    fn validate(&mut self) -> Result<(), String> {
        if let Some(id) = &self.id {
            validate_id(id)?;
        }
        self.name = self.name.trim().to_owned();
        if self.name.is_empty() || self.name.len() > 100 || self.name.chars().any(char::is_control)
        {
            return Err("Server name must be 1–100 bytes with no control characters.".into());
        }
        self.host = self.host.trim().to_owned();
        self.username = self.username.trim().to_owned();
        if self.host.chars().any(char::is_control) || self.username.chars().any(char::is_control) {
            return Err("Server host and username cannot contain control characters.".into());
        }
        ConnectionGrid {
            cols: 1,
            rows: 1,
            cell_width: 1,
            cell_height: 1,
            graphics: false,
        }
        .options(self.host.clone(), self.port, self.username.clone())
        .validate()
        .map_err(|error| error.to_string())?;
        let credential = &self.authentication;
        validate_secret(credential.secret.as_deref())?;
        if credential.remember && credential.secret.as_deref().is_none_or(str::is_empty) {
            return Err("Enter the credential you want to save.".into());
        }
        match (&credential.method, &credential.key_id) {
            (Method::Key, Some(id)) => validate_id(id),
            (Method::Password, None) => Ok(()),
            _ => Err("Choose a saved private key or password authentication.".into()),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Destination {
    host: String,
    port: u16,
    username: String,
    revision: String,
    unlock_id: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct LegacyKey {
    name: String,
    fingerprint: String,
    private_key: String,
    unlock_id: String,
}

#[tauri::command]
pub async fn server_vault_status(store: tauri::State<'_, KeyStore>) -> Result<VaultStatus, String> {
    if store.is_available_platform() {
        store.call("serverStatus", ()).await
    } else {
        Ok(VaultStatus::default())
    }
}

#[tauri::command]
pub async fn server_vault_unlock(store: tauri::State<'_, KeyStore>) -> Result<VaultStatus, String> {
    store.call("serverUnlock", ()).await
}

#[tauri::command]
pub async fn server_vault_lock(store: tauri::State<'_, KeyStore>) -> Result<VaultStatus, String> {
    store.call("serverLock", ()).await
}

#[tauri::command]
pub async fn server_vault_reset(store: tauri::State<'_, KeyStore>) -> Result<VaultStatus, String> {
    store.call("serverReset", ()).await
}

pub(crate) async fn key_users(store: &KeyStore, key_id: &str) -> Result<Vec<String>, String> {
    let status: VaultStatus = store.call("serverStatus", ()).await?;
    Ok(status
        .profiles
        .into_iter()
        .filter(|profile| {
            matches!(&profile.authentication, PublicAuthentication::Key { key_id: id, .. } if id == key_id)
        })
        .map(|profile| profile.name)
        .collect())
}

#[tauri::command]
pub async fn server_profile_save(
    mut request: ProfileRequest,
    store: tauri::State<'_, KeyStore>,
) -> Result<VaultStatus, String> {
    request.validate()?;
    let mut unlock_id = None;
    if let Some(id) = &request.authentication.key_id {
        // A move is explicit in the editor. A saved key already in the vault
        // needs no second prompt and cannot be re-imported over its existing ID.
        let legacy: Option<LegacyKey> = store
            .call("serverLegacyKey", serde_json::json!({ "id": id }))
            .await?;
        if let Some(mut legacy) = legacy {
            let passphrase = request.authentication.secret.clone();
            let fingerprint = std::mem::take(&mut legacy.fingerprint);
            let (key, token) = tauri::async_runtime::spawn_blocking(move || {
                let prepared = prepare_key(SaveKeyRequest {
                    name: std::mem::take(&mut legacy.name),
                    private_key: std::mem::take(&mut legacy.private_key),
                    passphrase,
                })?;
                if prepared.fingerprint != fingerprint {
                    return Err("Saved key fingerprint did not match.".to_owned());
                }
                Ok((prepared, std::mem::take(&mut legacy.unlock_id)))
            })
            .await
            .map_err(|_| "Could not validate the saved private key.".to_owned())??;
            #[derive(Serialize)]
            #[serde(rename_all = "camelCase")]
            struct MoveKey<'a> {
                id: &'a str,
                key: crate::key_store::PreparedKey,
                unlock_id: String,
            }
            store
                .call::<()>(
                    "serverMoveKey",
                    MoveKey {
                        id,
                        key,
                        unlock_id: token.clone(),
                    },
                )
                .await?;
            unlock_id = Some(token);
        }
    }
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SaveProfile {
        #[serde(flatten)]
        request: ProfileRequest,
        unlock_id: Option<String>,
    }
    store
        .call("serverSaveProfile", SaveProfile { request, unlock_id })
        .await
}

#[tauri::command]
pub async fn server_profile_delete(
    id: String,
    store: tauri::State<'_, KeyStore>,
) -> Result<VaultStatus, String> {
    validate_id(&id)?;
    store
        .call("serverDeleteProfile", serde_json::json!({ "id": id }))
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri IPC arguments and injected state
pub async fn session_connect_profile(
    workspace: Option<String>,
    transport: Option<crate::ssh::session::Transport>,
    profile_id: String,
    secret: Option<String>,
    grid: ConnectionGrid,
    display: Option<crate::engine::display::TerminalDisplay>,
    events: tauri::ipc::Channel<crate::ssh::session::SessionEvent>,
    manager: tauri::State<'_, crate::ssh::manager::SessionManager>,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    use tauri::Manager;

    let mut secret = Zeroizing::new(secret);
    validate_id(&profile_id)?;
    validate_secret(secret.as_deref())?;
    let destination: Destination = app
        .state::<KeyStore>()
        .call("serverDestination", serde_json::json!({ "id": profile_id }))
        .await?;
    let options = grid.options(destination.host, destination.port, destination.username);
    let credential_app = app.clone();
    let authentication = Box::pin(async move {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct ResolveCredential {
            id: String,
            revision: String,
            unlock_id: String,
        }
        let request = ResolveCredential {
            id: profile_id,
            revision: destination.revision,
            unlock_id: destination.unlock_id,
        };
        // The SSH session polls this future only after host-key verification.
        let mut credential: StoredCredential = credential_app
            .state::<KeyStore>()
            .call("serverCredential", request)
            .await?;
        let primary = credential.secret.take().or_else(|| secret.take());
        if let Some(private_key) = credential.private_key.take() {
            Ok(Authentication::PrivateKey {
                private_key,
                passphrase: primary,
            })
        } else {
            Ok(Authentication::Password {
                password: primary.ok_or_else(|| "Enter the server password.".to_owned())?,
            })
        }
    });
    let (session_id, receiver) = manager
        .connect_deferred(
            options,
            Some(authentication),
            workspace,
            transport.unwrap_or_default(),
            display.unwrap_or_default(),
        )
        .await
        .map_err(|error| error.to_string())?;
    crate::forward_session_events(app, session_id, receiver, events);
    Ok(session_id)
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct StoredCredential {
    secret: Option<String>,
    private_key: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_connections_use_the_current_clients_graphics_capability() {
        for capability in [None, Some(true), Some(false)] {
            let mut grid =
                serde_json::json!({"cols": 80, "rows": 24, "cellWidth": 8, "cellHeight": 16});
            if let Some(enabled) = capability {
                grid["graphics"] = serde_json::Value::Bool(enabled);
            }
            let request: ConnectionGrid = serde_json::from_value(grid).unwrap();
            let options = request.options("fixture.invalid".into(), 22, "fixture".into());
            assert_eq!(options.graphics, capability.unwrap_or(false));
        }
    }
}
