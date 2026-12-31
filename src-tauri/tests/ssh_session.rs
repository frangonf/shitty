use shitty_lib::ssh::session::{Authentication, ConnectOptions};

#[test]
fn connection_options_require_a_host_user_and_nonzero_grid() {
    let mut options = ConnectOptions {
        host: String::new(),
        port: 22,
        username: String::new(),
        authentication: Authentication::Password {
            password: String::new(),
        },
        cols: 0,
        rows: 0,
        cell_width: 8,
        cell_height: 16,
        graphics: false,
    };
    assert!(options.validate().is_err());

    options.host = "example.com".to_owned();
    options.username = "user".to_owned();
    options.cols = 80;
    options.rows = 24;
    options.authentication = Authentication::Password {
        password: "secret".to_owned(),
    };
    assert!(options.validate().is_ok());
}

#[test]
fn saved_key_wire_credentials_cannot_bypass_native_resolution() {
    let options: ConnectOptions = serde_json::from_value(serde_json::json!({
        "host": "example.com", "port": 22, "username": "user",
        "authentication": { "type": "savedKey", "keyId": "aabbccdd-1234-4321-abcd-0123456789ab", "passphrase": "runtime-only" },
        "cols": 80, "rows": 24, "cellWidth": 8, "cellHeight": 16
    })).unwrap();
    assert!(!options.graphics);
    assert!(
        matches!(&options.authentication, Authentication::SavedKey { key_id, passphrase }
        if key_id == "aabbccdd-1234-4321-abcd-0123456789ab" && passphrase.as_deref() == Some("runtime-only"))
    );
    // Valid saved-key references pass validation; the session itself must
    // unlock them natively (see session_manager tests) before authenticating.
    assert!(options.validate().is_ok());

    for (key_id, passphrase) in [
        ("../other-file".to_owned(), None),
        (
            "aabbccdd-1234-4321-abcd-0123456789ab".to_owned(),
            Some("x".repeat(64 * 1024 + 1)),
        ),
    ] {
        assert!(
            options_with_saved_key(key_id, passphrase)
                .validate()
                .is_err()
        );
    }
}

#[test]
fn generic_connect_cannot_request_native_deferred_credentials() {
    let payload = serde_json::json!({
        "host": "other.example.com", "port": 22, "username": "user",
        "authentication": { "type": "deferred" },
        "cols": 80, "rows": 24, "cellWidth": 8, "cellHeight": 16
    });
    assert!(serde_json::from_value::<ConnectOptions>(payload).is_err());
}

fn options_with_saved_key(key_id: String, passphrase: Option<String>) -> ConnectOptions {
    serde_json::from_value(serde_json::json!({
        "host": "example.com", "port": 22, "username": "user",
        "authentication": { "type": "savedKey", "keyId": key_id, "passphrase": passphrase },
        "cols": 80, "rows": 24, "cellWidth": 8, "cellHeight": 16
    }))
    .unwrap()
}

#[test]
fn accepts_camel_case_private_key_credentials_from_tauri() {
    let options: ConnectOptions = serde_json::from_value(serde_json::json!({
        "host": "example.com",
        "port": 22,
        "username": "user",
        "authentication": {
            "type": "privateKey",
            "privateKey": "-----BEGIN OPENSSH PRIVATE KEY-----",
            "passphrase": null
        },
        "cols": 80,
        "rows": 24,
        "cellWidth": 8,
        "cellHeight": 16
    }))
    .unwrap();

    assert!(matches!(
        options.authentication,
        Authentication::PrivateKey { .. }
    ));
}
