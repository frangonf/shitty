use std::time::Duration;

use bytes::Bytes;
use shitty_lib::blocks::{FeedItem, Integration, Phase};
use shitty_lib::engine::actor::{TerminalActor, TerminalEvent};
use shitty_lib::engine::ghostty::{
    KeyAction, KeyCode, KeyInput, KeyModifiers, MouseAction, MouseButton, MouseInput,
    ViewportScroll,
};
use shitty_lib::engine::snapshot::Snapshot;

async fn next_event(actor: &mut TerminalActor) -> TerminalEvent {
    tokio::time::timeout(Duration::from_secs(1), actor.next_event())
        .await
        .expect("terminal event timed out")
        .expect("terminal actor stopped")
}

async fn next_frame_ready(actor: &mut TerminalActor) -> TerminalEvent {
    loop {
        let event = next_event(actor).await;
        if matches!(event, TerminalEvent::FrameReady) {
            return event;
        }
        assert!(matches!(event, TerminalEvent::ShittyUiRevision));
    }
}

#[tokio::test(flavor = "current_thread")]
async fn coalesces_remote_output_until_the_frame_is_pulled() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();

    actor.feed(Bytes::from_static(b"one")).await.unwrap();
    actor.feed(Bytes::from_static(b" two")).await.unwrap();

    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    assert!(
        tokio::time::timeout(Duration::from_millis(20), actor.next_event())
            .await
            .is_err()
    );
    let frame = actor.frame().await.unwrap();
    let snapshot = Snapshot::decode(&frame).unwrap();
    assert_eq!(snapshot.grapheme_at(0).unwrap(), vec!['o']);

    actor.feed(Bytes::from_static(b" three")).await.unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn drains_effect_bursts_larger_than_the_bounded_event_queue() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();

    actor.feed(Bytes::from(vec![0x07; 100])).await.unwrap();

    for _ in 0..100 {
        assert!(matches!(next_event(&mut actor).await, TerminalEvent::Bell));
    }
    assert!(matches!(
        next_event(&mut actor).await,
        TerminalEvent::ShittyUiRevision
    ));
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn shutdown_drains_pending_events_before_joining_the_actor_thread() {
    let actor = TerminalActor::spawn(20, 4, 100).unwrap();
    actor.feed(Bytes::from(vec![0x07; 100])).await.unwrap();

    tokio::time::timeout(Duration::from_secs(1), actor.close())
        .await
        .expect("terminal shutdown timed out")
        .unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn publishes_and_serves_the_semantic_feed_snapshot() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();

    actor
        .feed(Bytes::from_static(
            b"\x1b]133;A\x07$ \x1b]133;B\x07echo hi\x1b]133;C\x07\r\nhi\r\n\x1b]133;D;0\x07\x1b]133;A\x07$ \x1b]133;B\x07",
        ))
        .await
        .unwrap();

    let first = next_event(&mut actor).await;
    let second = next_event(&mut actor).await;
    assert!(
        matches!(first, TerminalEvent::ShittyUiRevision)
            || matches!(second, TerminalEvent::ShittyUiRevision)
    );
    let snapshot = actor.semantic_snapshot().await.unwrap();
    assert_eq!(snapshot.version, 2);
    assert_eq!(snapshot.items.len(), 2);
    let FeedItem::Command(completed) = &snapshot.items[0] else {
        panic!("expected completed command");
    };
    assert_eq!(completed.command, "echo hi");
    assert_eq!(completed.phase, Phase::Completed);
    let FeedItem::Command(editing) = &snapshot.items[1] else {
        panic!("expected editing command");
    };
    assert_eq!(editing.phase, Phase::Editing);
    assert_eq!(editing.id, completed.id + 1);
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn coalesces_semantic_revisions_until_the_snapshot_is_pulled() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();

    actor.feed(Bytes::from_static(b"one")).await.unwrap();
    actor.feed(Bytes::from_static(b" two")).await.unwrap();

    let first = next_event(&mut actor).await;
    let second = next_event(&mut actor).await;
    assert!(
        matches!(first, TerminalEvent::ShittyUiRevision)
            || matches!(second, TerminalEvent::ShittyUiRevision)
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(20), actor.next_event())
            .await
            .is_err()
    );
    let snapshot = actor.semantic_snapshot().await.unwrap();
    assert_eq!(snapshot.integration, Integration::Pending);

    actor.feed(Bytes::from_static(b" three")).await.unwrap();
    let next = next_event(&mut actor).await;
    let next = if matches!(next, TerminalEvent::FrameReady) {
        next_event(&mut actor).await
    } else {
        next
    };
    assert!(matches!(next, TerminalEvent::ShittyUiRevision));
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn publishes_a_new_frame_after_scrolling_the_viewport() {
    let mut actor = TerminalActor::spawn(8, 2, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"one\r\ntwo\r\nthree\r\nfour"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    let live = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();

    actor.scroll(ViewportScroll::Delta(-1)).await.unwrap();

    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    let history = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert!(history.scroll_y < live.scroll_y);
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn terminal_input_returns_a_scrolled_viewport_to_live_output() {
    let mut actor = TerminalActor::spawn(8, 2, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"one\r\ntwo\r\nthree\r\nfour"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    let live = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    actor.scroll(ViewportScroll::Delta(-1)).await.unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    let _ = actor.frame().await.unwrap();

    actor.text("x".to_owned()).await.unwrap();

    let first = next_event(&mut actor).await;
    let second = next_event(&mut actor).await;
    assert!(
        matches!(first, TerminalEvent::TransportWrite(ref bytes) if bytes == b"x")
            || matches!(second, TerminalEvent::TransportWrite(ref bytes) if bytes == b"x")
    );
    assert!(
        matches!(first, TerminalEvent::FrameReady) || matches!(second, TerminalEvent::FrameReady)
    );
    assert_eq!(
        Snapshot::decode(&actor.frame().await.unwrap())
            .unwrap()
            .scroll_y,
        live.scroll_y
    );
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn emits_mode_aware_input_and_resize_for_the_transport() {
    let mut actor = TerminalActor::spawn(80, 24, 100).unwrap();
    actor.feed(Bytes::from_static(b"\x1b[?1h")).await.unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    let _ = actor.frame().await.unwrap();

    actor
        .key(KeyInput {
            code: KeyCode::ArrowUp,
            action: KeyAction::Press,
            modifiers: KeyModifiers::default(),
            text: None,
            unshifted: None,
        })
        .await
        .unwrap();
    assert!(matches!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(bytes) if bytes == b"\x1bOA"
    ));

    actor.resize(30, 100, 8, 16).await.unwrap();
    assert!(matches!(
        next_event(&mut actor).await,
        TerminalEvent::WindowChange {
            rows: 30,
            cols: 100,
            pixel_width: 800,
            pixel_height: 480
        }
    ));

    actor
        .feed(Bytes::from_static(b"\x1b[?1004h\x1b[?1000h\x1b[?1006h"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    actor.focus(true).await.unwrap();
    assert!(matches!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(bytes) if bytes == b"\x1b[I"
    ));
    actor
        .mouse(MouseInput {
            action: MouseAction::Press,
            button: Some(MouseButton::Left),
            x: 9.0,
            y: 17.0,
            modifiers: KeyModifiers::default(),
            any_button_pressed: true,
        })
        .await
        .unwrap();
    assert!(matches!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(bytes) if bytes == b"\x1b[<0;2;2M"
    ));
    actor.close().await.unwrap();
}
