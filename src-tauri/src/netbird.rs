//! An explicit scheme keeps saved profiles, bookmarks and known-host pins
//! scoped to the peer route. Never resolve a NetBird address through system DNS.
use crate::key_store::KeyStore;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use tokio::io::{AsyncRead, AsyncWrite};

#[cfg(any(target_os = "android", all(test, netbird_lab)))]
mod native;

#[derive(Clone, Copy, Debug)]
pub(crate) enum Peer {
    Direct(IpAddr),
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    NetBird(native::Destination),
}

pub(crate) trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}
type Connection = Box<dyn Stream>;

pub(crate) fn address(host: &str) -> Result<Option<Ipv4Addr>, String> {
    let host = host.trim();
    if let Some(raw) = host.strip_prefix("netbird://") {
        return raw
            .parse()
            .map(Some)
            .map_err(|_| "Enter a NetBird peer IPv4 address.".into());
    }
    if host.contains("://") {
        return Err("Unsupported host scheme.".into());
    }
    Ok(None)
}

pub(crate) async fn connect(host: &str, port: u16) -> Result<(Connection, Peer), String> {
    if let Some(_ip) = address(host)? {
        #[cfg(any(target_os = "android", all(test, netbird_lab)))]
        {
            let peer = Peer::NetBird(native::Destination::new(_ip)?);
            return Ok((peer.tcp(port).await?, peer));
        }
        #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
        return Err("Embedded NetBird is available on Android only.".into());
    }
    let stream = tokio::net::TcpStream::connect((host, port))
        .await
        .map_err(|e| e.to_string())?;
    let ip = stream.peer_addr().map_err(|e| e.to_string())?.ip();
    Ok((Box::new(stream), Peer::Direct(ip)))
}

impl Peer {
    pub(crate) async fn tcp(self, port: u16) -> Result<Connection, String> {
        match self {
            Self::Direct(ip) => Ok(Box::new(
                tokio::net::TcpStream::connect((ip, port))
                    .await
                    .map_err(|e| e.to_string())?,
            )),
            #[cfg(any(target_os = "android", all(test, netbird_lab)))]
            Self::NetBird(destination) => destination.tcp(port).await,
        }
    }

    pub(crate) fn mosh(self, port: u16) -> Result<MoshRoute, String> {
        match self {
            Self::Direct(ip) => Ok(MoshRoute::Direct(SocketAddr::new(ip, port))),
            #[cfg(any(target_os = "android", all(test, netbird_lab)))]
            Self::NetBird(destination) => {
                native::Datagrams::bind(destination, port).map(MoshRoute::NetBird)
            }
        }
    }
}

pub(crate) enum MoshRoute {
    Direct(SocketAddr),
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    NetBird(native::Datagrams),
}

impl MoshRoute {
    pub(crate) fn endpoint(&self) -> Result<SocketAddr, String> {
        match self {
            Self::Direct(addr) => Ok(*addr),
            #[cfg(any(target_os = "android", all(test, netbird_lab)))]
            Self::NetBird(route) => route.endpoint(),
        }
    }

    pub(crate) async fn follow(&mut self, _port: Option<u16>) -> Result<(), String> {
        match self {
            Self::Direct(_) => Ok(()),
            #[cfg(any(target_os = "android", all(test, netbird_lab)))]
            Self::NetBird(route) => route.follow(_port.ok_or("Missing Mosh socket.")?).await,
        }
    }
}

// Only one lifecycle operation at a time, including the device prompt.
static CHANGING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
fn begin_change() -> Result<tokio::sync::MutexGuard<'static, ()>, String> {
    CHANGING
        .try_lock()
        .map_err(|_| "NetBird is busy. Try again shortly.".into())
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct PeerEntry {
    pub name: String,
    pub ip: Ipv4Addr,
    pub status: String,
}

#[tauri::command]
pub(crate) async fn netbird_peers() -> Result<Vec<PeerEntry>, String> {
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    return tokio::task::spawn_blocking(native::peers)
        .await
        .map_err(|_| "Could not list peers.")?;
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    Err("NetBird is unavailable.".into())
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct VaultStatus {
    available: bool,
    saved: bool,
}

#[tauri::command]
pub(crate) async fn netbird_vault_status(
    store: tauri::State<'_, KeyStore>,
) -> Result<VaultStatus, String> {
    store.call("netbirdStatus", ()).await
}

#[tauri::command]
pub(crate) async fn netbird_save(store: tauri::State<'_, KeyStore>) -> Result<(), String> {
    let _guard = begin_change()?;
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    {
        #[derive(serde::Serialize)]
        struct Save<'a> {
            identity: &'a str,
        }
        let identity = tokio::task::spawn_blocking(native::identity)
            .await
            .map_err(|_| "Could not save NetBird.")??;
        store
            .call(
                "netbirdSave",
                Save {
                    identity: &identity,
                },
            )
            .await
            .map_err(|_| "Identity not saved. You can try again while connected.".into())
    }
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    {
        let _ = store;
        Err("NetBird is unavailable.".into())
    }
}

#[tauri::command]
pub(crate) async fn netbird_reconnect(store: tauri::State<'_, KeyStore>) -> Result<(), String> {
    let _guard = begin_change()?;
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    {
        if native::current() != 0 {
            return Err("Already joined.".into());
        }
        // No command returns the unlocked identity to the WebView.
        #[derive(serde::Deserialize, zeroize::ZeroizeOnDrop)]
        struct Saved {
            identity: String,
        }
        let saved: Saved = store
            .call("netbirdUnlock", ())
            .await
            .map_err(|_| "Could not unlock this identity. Check the device screen lock.")?;
        tokio::task::spawn_blocking(move || native::restore(&saved.identity))
            .await
            .map_err(|_| "Could not reconnect to NetBird.")?
    }
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    {
        let _ = store;
        Err("NetBird is unavailable.".into())
    }
}

#[tauri::command]
pub(crate) async fn netbird_forget(store: tauri::State<'_, KeyStore>) -> Result<(), String> {
    let _guard = begin_change()?;
    if netbird_status() != Some(false) {
        return Err("Disconnect NetBird before forgetting this identity.".into());
    }
    store.call("netbirdForget", ()).await
}

#[tauri::command]
pub(crate) fn netbird_status() -> Option<bool> {
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    return Some(native::current() != 0);
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    None
}

#[tauri::command]
pub(crate) async fn netbird_join(management_url: String, setup_key: String) -> Result<(), String> {
    let key = zeroize::Zeroizing::new(setup_key);
    let _guard = begin_change()?;
    if management_url.len() > 2048 || key.trim().is_empty() || key.len() > 1024 {
        return Err("Enter a management URL and setup key.".into());
    }
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    return tokio::task::spawn_blocking(move || native::join(&management_url, &key))
        .await
        .map_err(|_| "Could not start NetBird.")?;
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    Err("NetBird is unavailable.".into())
}

#[tauri::command]
pub(crate) async fn netbird_leave() -> Result<(), String> {
    let _guard = begin_change()?;
    #[cfg(any(target_os = "android", all(test, netbird_lab)))]
    return tokio::task::spawn_blocking(native::leave)
        .await
        .map_err(|_| "Could not stop NetBird.")?;
    #[cfg(not(any(target_os = "android", all(test, netbird_lab))))]
    Err("NetBird is unavailable.".into())
}

#[cfg(all(test, netbird_lab))]
pub(crate) async fn exercise_restore() {
    let enrolled = native::current();
    let identity = native::identity().unwrap();
    assert!(!identity.contains("00000000-0000-4000-8000-000000000001"));
    netbird_leave().await.unwrap();
    assert!(netbird_peers().await.is_err());
    native::restore(&identity).unwrap();
    assert_ne!(native::current(), enrolled);
    let restored = native::identity().unwrap();
    assert!(*identity == *restored);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn never_falls_back_to_system_network() {
        assert_eq!(address("example.org"), Ok(None));
        assert_eq!(address("::1"), Ok(None));
        for host in [
            "netbird://",
            "netbird://localhost",
            "NETBIRD://127.0.0.1",
            "netbird://100.64.0.1:22",
            "netbird://100.64.0.1/",
        ] {
            assert!(address(host).is_err());
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(connect("netbird://127.0.0.1", port).await.is_err());
        assert!(connect("127.0.0.1", port).await.is_ok());
        let mut pins = crate::ssh::known_hosts::KnownHosts::default();
        pins.trust("127.0.0.1", port, "direct".into());
        assert_eq!(
            pins.classify("netbird://127.0.0.1", port, "direct"),
            crate::ssh::known_hosts::HostKeyStatus::Unknown
        );
    }
}
