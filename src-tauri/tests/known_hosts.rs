use std::sync::{Arc, Mutex};
use std::time::Duration;

use shitty_lib::ssh::known_hosts::{HostKeyBroker, HostKeyPrompt, HostKeyStatus, KnownHosts};

#[test]
fn distinguishes_unknown_trusted_and_changed_host_keys() {
    let mut known = KnownHosts::default();

    assert_eq!(
        known.classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Unknown
    );
    known.trust("example.com", 22, "SHA256:first".to_owned());
    assert_eq!(
        known.classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Trusted
    );
    assert_eq!(
        known.classify("example.com", 22, "SHA256:second"),
        HostKeyStatus::Changed {
            previous_fingerprint: "SHA256:first".to_owned()
        }
    );
    assert_eq!(
        known.classify("example.com", 2222, "SHA256:first"),
        HostKeyStatus::Unknown
    );
}

#[test]
fn persists_host_fingerprints_without_credentials() {
    let path = std::env::temp_dir().join(format!(
        "shitty-known-hosts-{}-{}.json",
        std::process::id(),
        std::thread::current().name().unwrap_or("test")
    ));
    let mut known = KnownHosts::default();
    known.trust("example.com", 22, "SHA256:first".to_owned());
    known.save(&path).unwrap();

    let loaded = KnownHosts::load(&path).unwrap();

    assert_eq!(
        loaded.classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Trusted
    );
    let _ = std::fs::remove_file(path);
}

#[tokio::test(flavor = "current_thread")]
async fn changed_keys_are_not_replaced_when_the_user_rejects_them() {
    let mut initial = KnownHosts::default();
    initial.trust("example.com", 22, "SHA256:first".to_owned());
    let known = Arc::new(Mutex::new(initial));
    let (prompts, mut prompt_events) = tokio::sync::mpsc::channel(1);
    let broker = HostKeyBroker::new(Arc::clone(&known), prompts);

    let verification = tokio::spawn(async move {
        broker
            .verify("example.com", 22, "ssh-ed25519", "SHA256:second")
            .await
    });
    let prompt = tokio::time::timeout(Duration::from_secs(1), prompt_events.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(prompt.previous_fingerprint, Some("SHA256:first".to_owned()));
    prompt.decision.send(false).unwrap();

    assert!(!verification.await.unwrap());
    assert_eq!(
        known
            .lock()
            .unwrap()
            .classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Trusted
    );
}

#[tokio::test(flavor = "current_thread")]
async fn concurrent_approvals_cannot_overwrite_a_key_trusted_after_the_prompt() {
    let known = Arc::new(Mutex::new(KnownHosts::default()));
    let (first_prompts, mut first_events) = tokio::sync::mpsc::channel(1);
    let (second_prompts, mut second_events) = tokio::sync::mpsc::channel(1);
    let first_broker = HostKeyBroker::new(Arc::clone(&known), first_prompts);
    let second_broker = HostKeyBroker::new(Arc::clone(&known), second_prompts);

    let first = tokio::spawn(async move {
        first_broker
            .verify("example.com", 22, "ssh-ed25519", "SHA256:first")
            .await
    });
    let second = tokio::spawn(async move {
        second_broker
            .verify("example.com", 22, "ssh-ed25519", "SHA256:second")
            .await
    });
    let first_prompt = first_events.recv().await.unwrap();
    let second_prompt = second_events.recv().await.unwrap();
    first_prompt.decision.send(true).unwrap();
    assert!(first.await.unwrap());
    second_prompt.decision.send(true).unwrap();

    assert!(!second.await.unwrap());
    assert_eq!(
        known
            .lock()
            .unwrap()
            .classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Trusted
    );
}

#[tokio::test(flavor = "current_thread")]
async fn unknown_keys_wait_for_an_explicit_decision_before_becoming_trusted() {
    let known = Arc::new(Mutex::new(KnownHosts::default()));
    let (prompts, mut prompt_events) = tokio::sync::mpsc::channel(1);
    let broker = HostKeyBroker::new(Arc::clone(&known), prompts);

    let verification = tokio::spawn(async move {
        broker
            .verify("example.com", 22, "ssh-ed25519", "SHA256:first")
            .await
    });
    let HostKeyPrompt {
        fingerprint,
        previous_fingerprint,
        decision,
        ..
    } = tokio::time::timeout(Duration::from_secs(1), prompt_events.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fingerprint, "SHA256:first");
    assert_eq!(previous_fingerprint, None);
    decision.send(true).unwrap();

    assert!(verification.await.unwrap());
    assert_eq!(
        known
            .lock()
            .unwrap()
            .classify("example.com", 22, "SHA256:first"),
        HostKeyStatus::Trusted
    );
}
