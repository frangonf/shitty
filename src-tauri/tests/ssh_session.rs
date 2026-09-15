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
    };
    assert!(options.validate().is_err());

    options.host = "example.com".to_owned();
    options.username = "fran".to_owned();
    options.cols = 80;
    options.rows = 24;
    options.authentication = Authentication::Password {
        password: "secret".to_owned(),
    };
    assert!(options.validate().is_ok());
}

#[test]
fn accepts_camel_case_private_key_credentials_from_tauri() {
    let options: ConnectOptions = serde_json::from_value(serde_json::json!({
        "host": "example.com",
        "port": 22,
        "username": "fran",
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
