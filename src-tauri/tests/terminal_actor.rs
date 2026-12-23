use std::time::Duration;

use bytes::Bytes;
use shitty_lib::blocks::{FeedItem, Integration, Phase};
use shitty_lib::engine::actor::{ActorError, TerminalActor, TerminalEvent};
use shitty_lib::engine::ghostty::{
    KeyAction, KeyCode, KeyInput, KeyModifiers, MouseAction, MouseButton, MouseInput,
    ViewportScroll,
};
use shitty_lib::engine::snapshot::{ROW_DIRTY, Snapshot};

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
async fn synchronized_output_defers_an_in_flight_frame_until_the_redraw_finishes() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?1049h"))
        .await
        .unwrap();
    next_frame_ready(&mut actor).await;
    actor
        .feed(Bytes::from_static(b"\x1b[?2026h\x1b[1;1Hpartial"))
        .await
        .unwrap();
    let pending = actor.frame();
    tokio::pin!(pending);
    assert!(
        tokio::time::timeout(Duration::from_millis(20), &mut pending)
            .await
            .is_err()
    );

    actor
        .feed(Bytes::from_static(b"\x1b[1;1Hcomplete\x1b[?2026l"))
        .await
        .unwrap();
    let frame = tokio::time::timeout(Duration::from_secs(1), &mut pending)
        .await
        .unwrap()
        .unwrap();
    let snapshot = Snapshot::decode(&frame).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('c'));
}

#[tokio::test(flavor = "current_thread")]
async fn back_to_back_holds_publish_completed_frames_without_exposing_partial_output() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?1049h\x1b[?2026hA"))
        .await
        .unwrap();

    // Both boundaries are inside one read. A pull already waiting for A
    // must finish even while B is incomplete.
    {
        let pending = actor.frame();
        tokio::pin!(pending);
        assert!(
            tokio::time::timeout(Duration::from_millis(20), &mut pending)
                .await
                .is_err()
        );
        actor
            .feed(Bytes::from_static(b"1\x1b[?2026l\x1b[?2026h\x1b[HB"))
            .await
            .unwrap();
        let frame = tokio::time::timeout(Duration::from_secs(1), pending)
            .await
            .unwrap()
            .unwrap();
        let snapshot = Snapshot::decode(&frame).unwrap();
        assert!(snapshot.alt_screen);
        assert_eq!(snapshot.cells[0].cp, u32::from('A'));
        assert_eq!(snapshot.cells[1].cp, u32::from('1'));
    }

    // The next completed frame also generates a notification without
    // an outstanding pull. Split the new hold's CSI across two reads.
    actor
        .feed(Bytes::from_static(b"2\x1b[?2026l\x1b[?20"))
        .await
        .unwrap();
    actor.feed(Bytes::from_static(b"26h\x1b[HC")).await.unwrap();
    next_frame_ready(&mut actor).await;
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('B'));
    assert_eq!(snapshot.cells[1].cp, u32::from('2'));

    actor
        .feed(Bytes::from_static(b"3\x1b[?2026l"))
        .await
        .unwrap();
    next_frame_ready(&mut actor).await;
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('C'));
    assert_eq!(snapshot.cells[1].cp, u32::from('3'));
}

#[tokio::test(flavor = "current_thread")]
async fn superseding_a_buffered_redraw_preserves_its_damage() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    actor.frame().await.unwrap();
    actor
        .feed(Bytes::from_static(
            b"\x1b[?2026hA\x1b[?2026l\x1b[?2026h\x1b[2;1HB",
        ))
        .await
        .unwrap();
    next_frame_ready(&mut actor).await;
    actor
        .feed(Bytes::from_static(b"\x1b[?2026l"))
        .await
        .unwrap();
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('A'));
    assert_eq!(snapshot.cells[20].cp, u32::from('B'));
    assert!(!snapshot.full_damage);
    assert_ne!(snapshot.row_meta[0].flags & ROW_DIRTY, 0);
    assert_ne!(snapshot.row_meta[1].flags & ROW_DIRTY, 0);
    assert_eq!(snapshot.row_meta[3].flags & ROW_DIRTY, 0);
}

#[tokio::test(flavor = "current_thread")]
async fn synchronized_output_recovers_when_the_end_marker_never_arrives() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?2026hvisible on timeout"))
        .await
        .unwrap();
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::ShittyUiRevision
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(20), actor.next_event())
            .await
            .is_err()
    );
    next_frame_ready(&mut actor).await;
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('v'));

    actor
        .feed(Bytes::from_static(b"\x1b[?2026h\x1b[1;1Hnext\x1b[?2026l"))
        .await
        .unwrap();
    next_frame_ready(&mut actor).await;
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert_eq!(snapshot.cells[0].cp, u32::from('n'));
}

#[tokio::test(flavor = "current_thread")]
async fn command_reuse_without_bracketed_paste_never_writes_or_clears_the_draft() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();

    for (command, clear_draft) in [
        ("echo first\necho second", true),
        ("echo first\recho second", true),
        ("echo first\r\necho second", false),
    ] {
        let error = actor
            .reuse_command(command.to_owned(), clear_draft)
            .await
            .unwrap_err();
        assert!(error.to_string().contains("multiline"));
        assert!(
            tokio::time::timeout(Duration::from_millis(20), actor.next_event())
                .await
                .is_err(),
            "unsafe reuse must not send even the draft-clearing key"
        );
    }
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn multiline_command_reuse_never_writes_even_when_bracketed_paste_was_enabled() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?2004h"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));

    let error = actor
        .reuse_command("echo first\necho second".to_owned(), true)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("multiline"));
    assert!(
        tokio::time::timeout(Duration::from_millis(20), actor.next_event())
            .await
            .is_err()
    );
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn single_line_command_reuse_works_without_bracketed_paste() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();

    actor
        .reuse_command("echo first".to_owned(), true)
        .await
        .unwrap();
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x15echo first".to_vec())
    );
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn single_line_command_reuse_is_pasted_without_enter() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?2004h"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));

    actor
        .reuse_command("echo first".to_owned(), true)
        .await
        .unwrap();
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x15\x1b[200~echo first\x1b[201~".to_vec())
    );
    actor.close().await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn single_line_command_reuse_clears_the_draft_in_the_active_keyboard_mode()
-> Result<(), ActorError> {
    let mut actor = TerminalActor::spawn(40, 8, 100)?;
    actor.feed(Bytes::from_static(b"\x1b[>1u")).await?;
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));

    actor.reuse_command("echo first".to_owned(), true).await?;
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x1b[117;5uecho first".to_vec())
    );
    actor.close().await
}

#[tokio::test(flavor = "current_thread")]
async fn ordinary_multiline_paste_remains_mode_aware() {
    let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();
    actor.paste("first\nsecond".to_owned()).await.unwrap();
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(b"first\rsecond".to_vec())
    );
    actor
        .feed(Bytes::from_static(b"\x1b[?2004h"))
        .await
        .unwrap();
    assert!(matches!(
        next_frame_ready(&mut actor).await,
        TerminalEvent::FrameReady
    ));
    actor.paste("first\nsecond".to_owned()).await.unwrap();
    assert_eq!(
        next_event(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x1b[200~first\nsecond\x1b[201~".to_vec())
    );
    actor.close().await.unwrap();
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
