use shitty_lib::ssh::known_hosts::KnownHosts;
use shitty_lib::ssh::manager::SessionManager;

#[tokio::test(flavor = "current_thread")]
async fn rejects_commands_for_unknown_sessions() {
    let manager = SessionManager::new(KnownHosts::default(), None);

    assert!(manager.frame(99).await.is_err());
    assert!(manager.disconnect(99).await.is_err());
}
