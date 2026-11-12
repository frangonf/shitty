use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use shitty_lib::ssh::known_hosts::KnownHosts;
use shitty_lib::ssh::manager::SessionManager;
use shitty_lib::ssh::session::{ConnectOptions, SavedKeyUnlock, SessionEvent, SessionStatus};

fn saved_key_options(port: u16) -> ConnectOptions {
    serde_json::from_value(serde_json::json!({
        "host": "127.0.0.1", "port": port, "username": "user",
        "authentication": {
            "type": "savedKey",
            "keyId": "aabbccdd-1234-4321-abcd-0123456789ab",
            "passphrase": null
        },
        "cols": 80, "rows": 24, "cellWidth": 8, "cellHeight": 16
    }))
    .unwrap()
}

#[tokio::test(flavor = "current_thread")]
async fn saved_keys_never_connect_without_a_native_unlocker() {
    let manager = SessionManager::new(KnownHosts::default(), None);

    let error = manager
        .connect(saved_key_options(22), None)
        .await
        .unwrap_err();

    assert_eq!(
        error.to_string(),
        "Saved keys are unavailable on this device."
    );
}

#[tokio::test(flavor = "current_thread")]
async fn saved_keys_are_not_unlocked_before_the_server_is_verified() {
    // A peer that closes before the SSH handshake: no host key is ever
    // verified, so device authentication must never be requested.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        if let Ok((stream, _)) = listener.accept().await {
            drop(stream);
        }
    });
    let unlocked = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&unlocked);
    let unlock: SavedKeyUnlock = Arc::new(move |_, _| {
        flag.store(true, Ordering::SeqCst);
        Box::pin(async { Err("unexpected unlock".to_owned()) })
    });
    let manager = SessionManager::new(KnownHosts::default(), None);

    let (_, mut events) = manager
        .connect(saved_key_options(port), Some(unlock))
        .await
        .unwrap();
    let disconnected = tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(event) = events.recv().await {
            if event
                == (SessionEvent::Status {
                    status: SessionStatus::Disconnected,
                })
            {
                return true;
            }
        }
        false
    })
    .await
    .unwrap();

    assert!(disconnected);
    assert!(!unlocked.load(Ordering::SeqCst));
}

#[tokio::test(flavor = "current_thread")]
async fn rejects_commands_for_unknown_sessions() {
    let manager = SessionManager::new(KnownHosts::default(), None);

    assert!(manager.frame(99).await.is_err());
    assert!(manager.ui_snapshot(99).await.is_err());
    assert!(manager.scroll(99, -3).await.is_err());
    assert!(manager.disconnect(99).await.is_err());
}

#[tokio::test(flavor = "current_thread")]
async fn rejects_unbounded_scroll_deltas_before_session_lookup() {
    let manager = SessionManager::new(KnownHosts::default(), None);

    let error = manager.scroll(99, i32::MAX).await.unwrap_err();

    assert_eq!(error.to_string(), "terminal scroll delta is too large");
}
