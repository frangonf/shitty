//! Saved keys stay behind the native credential boundary; React receives only metadata.

use crate::ssh::session::Authentication;
use zeroize::{Zeroize, ZeroizeOnDrop};

pub async fn resolve_authentication<F, Fut>(
    mut authentication: Authentication,
    unlock: F,
) -> Result<Authentication, String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<String, String>>,
{
    if let Authentication::SavedKey { key_id, passphrase } = &mut authentication {
        validate_id(key_id)?;
        if passphrase
            .as_ref()
            .is_some_and(|value| value.len() > 64 * 1024)
        {
            return Err("Private-key credentials are too large.".into());
        }
        let private_key = unlock(key_id.clone()).await?;
        return Ok(Authentication::PrivateKey {
            private_key,
            passphrase: passphrase.take(),
        });
    }
    Ok(authentication)
}

pub(crate) fn validate_id(id: &str) -> Result<(), String> {
    if id.len() != 36
        || !id.bytes().enumerate().all(|(index, byte)| {
            if [8, 13, 18, 23].contains(&index) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
    {
        return Err("Invalid saved-key identifier.".into());
    }
    Ok(())
}

#[derive(serde::Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct SaveKeyRequest {
    pub name: String,
    pub private_key: String,
    pub passphrase: Option<String>,
}

#[derive(serde::Serialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct PreparedKey {
    name: String,
    private_key: String,
    pub(crate) fingerprint: String,
    pub(crate) public_key: String,
    needs_passphrase: bool,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedKey {
    pub id: String,
    pub name: String,
    pub fingerprint: String,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct KeyListing {
    pub available: bool,
    pub keys: Vec<SavedKey>,
}

#[derive(Default)]
pub struct KeyStore {
    #[cfg(target_os = "android")]
    handle: Option<tauri::plugin::PluginHandle<tauri::Wry>>,
}

impl KeyStore {
    pub(crate) async fn call<T: serde::de::DeserializeOwned>(
        &self,
        command: &str,
        payload: impl serde::Serialize,
    ) -> Result<T, String> {
        #[cfg(target_os = "android")]
        if let Some(handle) = &self.handle {
            return handle.run_mobile_plugin_async(command, payload).await.map_err(|_| {
                "Could not use the credential vault. Check the device screen lock and try again.".to_owned()
            });
        }
        #[cfg(not(target_os = "android"))]
        let _ = (command, payload);
        Err("Saved keys require Android 11+ and a secure screen lock.".into())
    }

    pub async fn list(&self) -> Result<KeyListing, String> {
        if self.is_available_platform() {
            return self.call("list", ()).await;
        }
        Ok(KeyListing {
            available: false,
            keys: Vec::new(),
        })
    }

    pub(crate) fn is_available_platform(&self) -> bool {
        #[cfg(target_os = "android")]
        return self.handle.is_some();
        #[cfg(not(target_os = "android"))]
        false
    }

    pub async fn save(&self, request: SaveKeyRequest) -> Result<SavedKey, String> {
        let prepared = tauri::async_runtime::spawn_blocking(move || prepare_key(request))
            .await
            .map_err(|_| "Could not validate private key.".to_owned())??;
        self.call("save", prepared).await
    }

    pub async fn delete(&self, id: String) -> Result<(), String> {
        validate_id(&id)?;
        if self.is_available_platform() {
            let profiles = crate::server_profiles::key_users(self, &id).await?;
            if !profiles.is_empty() {
                return Err(format!(
                    "Change the key in these saved servers first: {}.",
                    profiles.join(", ")
                ));
            }
        }
        self.call("delete", serde_json::json!({ "id": id })).await
    }

    /// `destination` is display-only text for the system prompt (`user@host`).
    pub async fn unlock(&self, id: String, destination: String) -> Result<String, String> {
        validate_id(&id)?;
        #[derive(serde::Deserialize, Zeroize, ZeroizeOnDrop)]
        #[serde(rename_all = "camelCase")]
        struct Unlocked {
            private_key: String,
        }
        let mut unlocked: Unlocked = self
            .call(
                "unlock",
                serde_json::json!({ "id": id, "destination": destination }),
            )
            .await?;
        Ok(std::mem::take(&mut unlocked.private_key))
    }
}

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager;
    tauri::plugin::Builder::new("ssh-key-store")
        // Defence in depth: the webview must never reach the native vault
        // (`plugin:ssh-key-store|unlock` would return a private key). The ACL
        // already denies it; handling every webview call here also stops
        // Tauri forwarding it to the Android plugin if a capability ever
        // grants it. Rust reaches the vault directly via `run_mobile_plugin`.
        .invoke_handler(|invoke| {
            invoke
                .resolver
                .reject("Saved-key operations are not available to the webview.");
            true
        })
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let store = KeyStore {
                handle: Some(
                    _api.register_android_plugin("com.frangonf.shitty", "KeyStorePlugin")?,
                ),
            };
            #[cfg(not(target_os = "android"))]
            let store = KeyStore::default();
            app.manage(store);
            Ok(())
        })
        .build()
}

pub fn prepare_key(mut request: SaveKeyRequest) -> Result<PreparedKey, String> {
    if request.name.trim().is_empty()
        || request.name.len() > 100
        || request.name.chars().any(char::is_control)
    {
        return Err("Key name must be 1–100 bytes with no control characters.".into());
    }
    if request.private_key.len() > 1024 * 1024
        || request
            .passphrase
            .as_ref()
            .is_some_and(|value| value.len() > 64 * 1024)
    {
        return Err("Private-key credentials are too large.".into());
    }
    let key = russh::keys::decode_secret_key(&request.private_key, request.passphrase.as_deref())
        .map_err(|_| "Invalid private key or incorrect passphrase.".to_owned())?;
    use russh::keys::PublicKeyBase64;
    Ok(PreparedKey {
        public_key: format!("{} {}", key.algorithm(), key.public_key_base64()),
        name: request.name.trim().to_owned(),
        needs_passphrase: request
            .passphrase
            .as_ref()
            .is_some_and(|_| russh::keys::decode_secret_key(&request.private_key, None).is_err()),
        private_key: std::mem::take(&mut request.private_key),
        fingerprint: key.public_key().fingerprint(Default::default()).to_string(),
    })
}

#[derive(Clone, Copy, Default, serde::Deserialize)]
pub enum KeyAlgorithm {
    #[default]
    #[serde(rename = "ssh-ed25519")]
    Ed25519,
    #[serde(rename = "ecdsa-sha2-nistp384")]
    P384,
    #[serde(rename = "ssh-mldsa44-ed25519")]
    MlDsa44Ed25519,
    #[serde(rename = "ssh-mldsa87-p384")]
    MlDsa87P384,
}

impl From<KeyAlgorithm> for russh::keys::Algorithm {
    fn from(value: KeyAlgorithm) -> Self {
        match value {
            KeyAlgorithm::Ed25519 => Self::Ed25519,
            KeyAlgorithm::P384 => Self::Ecdsa {
                curve: russh::keys::EcdsaCurve::NistP384,
            },
            KeyAlgorithm::MlDsa44Ed25519 => Self::MlDsa44Ed25519,
            KeyAlgorithm::MlDsa87P384 => Self::MlDsa87P384,
        }
    }
}

pub(crate) fn generate_private(algorithm: KeyAlgorithm) -> Result<russh::keys::PrivateKey, String> {
    use rand::{
        SeedableRng,
        rngs::{StdRng, SysRng},
    };
    use russh::keys::PrivateKey;
    let mut rng =
        StdRng::try_from_rng(&mut SysRng).map_err(|_| "Device randomness unavailable.")?;
    PrivateKey::random(&mut rng, algorithm.into()).map_err(|_| "SSH key generation failed.".into())
}

fn generate(name: String, algorithm: KeyAlgorithm) -> Result<PreparedKey, String> {
    use russh::keys::ssh_key::LineEnding;
    let key = generate_private(algorithm)?;
    let pem = key
        .to_openssh(LineEnding::LF)
        .map_err(|_| "Could not encode SSH key.")?;
    prepare_key(SaveKeyRequest {
        name,
        private_key: pem.to_string(),
        passphrase: None,
    })
}

#[tauri::command]
pub async fn key_generate(
    algorithm: Option<KeyAlgorithm>,
    name: String,
    store: tauri::State<'_, KeyStore>,
) -> Result<crate::server_profiles::VaultStatus, String> {
    #[derive(serde::Deserialize, serde::Serialize)]
    struct Grant {
        token: String,
    }
    #[derive(serde::Serialize)]
    struct Write {
        grant: Grant,
        key: PreparedKey,
    }
    let grant: Grant = store.call("keyGrant", ()).await?;
    let key =
        tauri::async_runtime::spawn_blocking(move || generate(name, algorithm.unwrap_or_default()))
            .await
            .map_err(|_| "Key generation failed.")??;
    store.call("generateKey", Write { grant, key }).await
}

#[tauri::command]
pub async fn key_rename(
    id: String,
    name: String,
    store: tauri::State<'_, KeyStore>,
) -> Result<crate::server_profiles::VaultStatus, String> {
    validate_id(&id)?;
    let name = name.trim();
    if name.is_empty() || name.len() > 100 || name.chars().any(char::is_control) {
        return Err("Choose a key name of 1–100 bytes.".into());
    }
    store
        .call("renameKey", serde_json::json!({"id":id,"name":name}))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generation_matches_public_metadata_and_uses_fresh_randomness() {
        for identifier in [
            "ssh-ed25519",
            "ecdsa-sha2-nistp384",
            "ssh-mldsa44-ed25519",
            "ssh-mldsa87-p384",
        ] {
            let algorithm: KeyAlgorithm =
                serde_json::from_value(serde_json::json!(identifier)).unwrap();
            let a = generate("device".into(), algorithm).unwrap();
            let b = generate("device".into(), algorithm).unwrap();
            assert_ne!(a.fingerprint, b.fingerprint);
            let public = russh::keys::PublicKey::from_openssh(&a.public_key).unwrap();
            let key = russh::keys::decode_secret_key(&a.private_key, None).unwrap();
            assert_eq!(public.algorithm().as_str(), identifier);
            assert_eq!(&public, key.public_key());
            assert_eq!(
                public.fingerprint(russh::keys::HashAlg::Sha256).to_string(),
                a.fingerprint
            );
            assert!(!a.needs_passphrase);
        }
        assert!(generate("  ".into(), KeyAlgorithm::Ed25519).is_err());
        assert!(serde_json::from_str::<KeyAlgorithm>(r#""ssh-dss""#).is_err());
    }
}
