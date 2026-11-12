use shitty_lib::key_store::{SaveKeyRequest, prepare_key, resolve_authentication};
use shitty_lib::ssh::session::Authentication;

#[tokio::test]
async fn malformed_saved_credentials_are_rejected_before_device_authentication() {
    for (key_id, passphrase) in [
        ("../other-file".into(), None),
        (
            "aabbccdd-1234-4321-abcd-0123456789ab".into(),
            Some("x".repeat(64 * 1024 + 1)),
        ),
    ] {
        let result =
            resolve_authentication(Authentication::SavedKey { key_id, passphrase }, |_| async {
                panic!("invalid credentials reached native unlock");
            })
            .await;
        assert!(result.is_err());
    }
    let result = resolve_authentication(
        Authentication::Password {
            password: "runtime-only".into(),
        },
        |_| async {
            panic!("password authentication must not access saved keys");
        },
    )
    .await
    .unwrap();
    assert!(matches!(&result, Authentication::Password { password } if password == "runtime-only"));
}

#[tokio::test]
async fn saved_keys_require_native_unlock_and_never_fall_back_on_cancellation() {
    let auth = Authentication::SavedKey {
        key_id: "aabbccdd-1234-4321-abcd-0123456789ab".into(),
        passphrase: Some("test-only".into()),
    };
    let resolved = resolve_authentication(auth, |id| async move {
        assert_eq!(id, "aabbccdd-1234-4321-abcd-0123456789ab");
        Ok(KEY.to_owned())
    })
    .await
    .unwrap();
    match &resolved {
        Authentication::PrivateKey {
            private_key,
            passphrase,
        } => {
            assert_eq!(private_key, KEY);
            assert_eq!(passphrase.as_deref(), Some("test-only"));
        }
        _ => panic!("saved key did not resolve to private-key authentication"),
    }

    let result = resolve_authentication(
        Authentication::SavedKey {
            key_id: "aabbccdd-1234-4321-abcd-0123456789ab".into(),
            passphrase: None,
        },
        |_| async { Err("Device authentication cancelled.".into()) },
    )
    .await;
    assert!(matches!(result, Err(message) if message == "Device authentication cancelled."));
}

#[cfg(not(target_os = "android"))]
#[tokio::test]
async fn unsupported_platforms_never_store_or_unlock_keys() {
    let store = shitty_lib::key_store::KeyStore::default();
    let listing = store.list().await.unwrap();
    assert!(!listing.available);
    assert!(listing.keys.is_empty());
    assert!(
        store
            .save(SaveKeyRequest {
                name: "Key".into(),
                private_key: KEY.into(),
                passphrase: Some("test-only".into())
            })
            .await
            .is_err()
    );
    assert!(
        store
            .unlock(
                "aabbccdd-1234-4321-abcd-0123456789ab".into(),
                "user@example.com".into()
            )
            .await
            .is_err()
    );
    assert!(
        store
            .delete("aabbccdd-1234-4321-abcd-0123456789ab".into())
            .await
            .is_err()
    );
}

const KEY: &str = include_str!("fixtures/ssh/encrypted_ed25519");

#[test]
fn rejects_invalid_or_unbounded_save_requests_without_echoing_secrets() {
    for (name, key, passphrase) in [
        (" ".into(), KEY.into(), "test-only".into()),
        ("x".repeat(101), KEY.into(), "test-only".into()),
        ("bad\nname".into(), KEY.into(), "test-only".into()),
        (
            "key".into(),
            "secret-invalid-key".into(),
            "test-only".into(),
        ),
        (
            "key".into(),
            "s".repeat(1024 * 1024 + 1),
            "test-only".into(),
        ),
        ("key".into(), KEY.into(), "s".repeat(64 * 1024 + 1)),
        ("key".into(), KEY.into(), "wrong-secret".into()),
    ] {
        let result = prepare_key(SaveKeyRequest {
            name,
            private_key: key,
            passphrase: Some(passphrase),
        });
        let Err(error) = result else {
            panic!("invalid request was accepted")
        };
        assert!(!error.contains("secret"));
        assert!(!error.contains("BEGIN"));
    }
}

#[test]
fn validates_an_encrypted_key_but_never_sends_its_passphrase_to_storage() {
    let prepared = prepare_key(SaveKeyRequest {
        name: "  Phone key  ".into(),
        private_key: KEY.into(),
        passphrase: Some("test-only".into()),
    })
    .unwrap();
    let payload = serde_json::to_value(prepared).unwrap();
    assert_eq!(payload["name"], "Phone key");
    assert_eq!(
        payload["fingerprint"],
        "SHA256:aKL37vD9Rk4nmlxG/2Cn1D6f8S7kQ9w++wzlmXevvyQ"
    );
    assert_eq!(payload["privateKey"], KEY);
    assert!(payload.get("passphrase").is_none());
}
