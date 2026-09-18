use shitty_lib::ssh::known_hosts::KnownHosts;
use shitty_lib::ssh::manager::SessionManager;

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
