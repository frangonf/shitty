//! One explicit public-key install on a verified password session.
use crate::{
    key_store::{KeyStore, validate_id},
    ssh::{manager::SessionManager, session::ConnectedHost},
};
use russh::{
    ChannelMsg, client,
    keys::{PublicKey, PublicKeyBase64, key::PrivateKeyWithHashAlg},
};
use std::{sync::Arc, time::Duration};

struct Pin(String);
impl client::Handler for Pin {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        Ok(self.0 == key.public_key().fingerprint(Default::default()).to_string())
    }
}

fn install_script(key: &PublicKey) -> Result<String, String> {
    let line = format!("{} {}", key.algorithm(), key.public_key_base64());
    if !line
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || b" +/=@._-".contains(&c))
    {
        return Err("Unsupported public key format.".into());
    }
    Ok(include_str!("install-key.sh").replace("__PUBLIC_LINE__", &line))
}

async fn install(host: &ConnectedHost, key: &PublicKey) -> Result<(), String> {
    let mut channel = host.channel().await?;
    channel
        .exec(true, install_script(key)?)
        .await
        .map_err(|_| "Could not request installation.")?;
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::ExitStatus { exit_status: 0 } => return Ok(()),
            ChannelMsg::ExitStatus { .. }
            | ChannelMsg::Close
            | ChannelMsg::Failure
            | ChannelMsg::ExitSignal { .. } => break,
            _ => {}
        }
    }
    Err("Server did not confirm installation. Check account paths and permissions.".into())
}

async fn verify(host: &ConnectedHost, key: russh::keys::PrivateKey) -> Result<(), String> {
    let stream = host.peer.tcp(host.port).await?;
    let mut client = client::connect_stream(
        Arc::new(client::Config::default()),
        stream,
        Pin(host.fingerprint.clone()),
    )
    .await
    .map_err(|_| "Could not verify the same host.")?;
    let hash = client
        .best_supported_rsa_hash()
        .await
        .map_err(|_| "Could not negotiate a signature.")?
        .flatten();
    let auth = client
        .authenticate_publickey(
            &host.username,
            PrivateKeyWithHashAlg::new(Arc::new(key), hash),
        )
        .await
        .map_err(|_| "Key verification failed.")?;
    if !auth.success() {
        return Err("The key was written but login failed. Keep password access.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn install_public_key(
    session_id: u64,
    id: String,
    fingerprint: String,
    confirmed: bool,
    passphrase: Option<String>,
    manager: tauri::State<'_, SessionManager>,
    store: tauri::State<'_, KeyStore>,
) -> Result<(), String> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    validate_id(&id)?;
    let info = manager.connected(session_id).await?;
    let host = info.get().ok_or("Connection ended.")?;
    if !confirmed || !host.password_login {
        return Err("Confirm from a verified password session.".into());
    }
    if passphrase.as_ref().is_some_and(|s| s.len() > 65536) {
        return Err("Passphrase too large.".into());
    }
    let private = zeroize::Zeroizing::new(
        store
            .unlock(id, format!("{}@{}", host.username, host.host))
            .await?,
    );
    let key = tauri::async_runtime::spawn_blocking(move || {
        russh::keys::decode_secret_key(&private, passphrase.as_deref())
    })
    .await
    .map_err(|_| "Could not read the key.")?
    .map_err(|_| "Check the key and passphrase.")?;
    if key.public_key().fingerprint(Default::default()).to_string() != fingerprint {
        return Err("Key changed. Review it again.".into());
    }
    tokio::time::timeout(Duration::from_secs(30), install(host, key.public_key()))
        .await
        .map_err(|_| "Installation timed out. Check the server before retrying.")??;
    tokio::time::timeout(Duration::from_secs(30), verify(host, key))
        .await
        .map_err(|_| "Key verification timed out. Keep password access.")?
}

#[cfg(test)]
mod loopback;

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{DirBuilderExt, PermissionsExt, symlink},
        process::Command,
    };

    #[test]
    fn installation_preserves_existing_entries_and_rejects_links() {
        let home = std::env::temp_dir().join(format!(
            "shitty-install-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::DirBuilder::new().mode(0o700).create(&home).unwrap();
        let dir = home.join(".ssh");
        fs::create_dir(&dir).unwrap();
        let file = dir.join("authorized_keys");
        fs::write(&file, "# previous entry").unwrap();
        let key = russh::keys::PrivateKey::from(
            russh::keys::ssh_key::private::Ed25519Keypair::from_seed(&[7; 32]),
        );
        let script = install_script(key.public_key()).unwrap();
        let run = || {
            Command::new("sh")
                .env("HOME", &home)
                .arg("-c")
                .arg(&script)
                .status()
                .unwrap()
                .success()
        };
        assert!(run());
        assert!(run());
        let contents = fs::read_to_string(&file).unwrap();
        assert!(contents.starts_with("# previous entry\n"));
        assert_eq!(contents.matches("ssh-ed25519").count(), 1);
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::hard_link(&file, dir.join("other")).unwrap();
        assert!(!run());
        fs::remove_file(dir.join("other")).unwrap();
        fs::rename(&file, dir.join("original")).unwrap();
        symlink("original", &file).unwrap();
        assert!(!run());
        assert_eq!(fs::read_to_string(&file).unwrap(), contents);
        fs::remove_dir_all(home).unwrap();
    }
}
