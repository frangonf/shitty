use std::time::Duration;

use bytes::Bytes;
use shitty_lib::engine::actor::{TerminalActor, TerminalEvent};
use shitty_lib::engine::ghostty::{
    EngineEffect, GhosttyEngine, KeyModifiers, MouseAction, MouseButton, MouseInput,
};

fn replies(engine: &GhosttyEngine) -> String {
    let mut output = Vec::new();
    for effect in engine.take_effects() {
        let EngineEffect::PtyWrite(bytes) = effect else {
            panic!("unexpected effect: {effect:?}")
        };
        output.extend(bytes);
    }
    String::from_utf8(output).unwrap()
}

#[test]
fn startup_probes_use_terminal_state_even_across_fragmented_reads() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.resize(24, 80, 17, 39).unwrap();
    for chunk in b"\x1b[c\x1b[>q\x1b[?2026$p\x1b[?2048$p\x1b[?1003$p\x1b[?1016$p\x1b[5;8H\x1b[6n\x1b[?6n\x1b[14t\x1b[16t\x1b[18t".chunks(3) {
        engine.feed(chunk);
    }
    assert_eq!(
        replies(&engine),
        concat!(
            "\x1b[?62;22;6c\x1bP>|shitty 0.1\x1b\\",
            "\x1b[?2026;2$y\x1b[?2048;2$y\x1b[?1003;2$y\x1b[?1016;2$y",
            "\x1b[5;8R\x1b[?5;8;1R\x1b[4;936;1360t\x1b[6;39;17t\x1b[8;24;80t"
        )
    );
    engine.feed(b"\x1b[?2026h\x1b[?2026$p\x1b[?2026l\x1b[?2026$p");
    assert_eq!(replies(&engine), "\x1b[?2026;1$y\x1b[?2026;2$y");
}

#[test]
fn pixel_tracking_accepts_hover_and_drag_within_a_single_cell() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.resize(24, 80, 20, 40).unwrap();
    let mut input = MouseInput {
        action: MouseAction::Motion,
        button: None,
        x: 25.0,
        y: 42.0,
        modifiers: KeyModifiers::default(),
        any_button_pressed: false,
    };
    assert!(engine.encode_mouse(&input).unwrap().is_empty());
    engine.feed(b"\x1b[?1003h\x1b[?1016h");
    assert_eq!(engine.encode_mouse(&input).unwrap(), b"\x1b[<35;25;42M");
    input.button = Some(MouseButton::Left);
    input.any_button_pressed = true;
    input.action = MouseAction::Press;
    assert_eq!(engine.encode_mouse(&input).unwrap(), b"\x1b[<0;25;42M");
    input.action = MouseAction::Motion;
    input.x = 26.0;
    assert_eq!(engine.encode_mouse(&input).unwrap(), b"\x1b[<32;26;42M");
    input.action = MouseAction::Release;
    input.any_button_pressed = false;
    assert_eq!(engine.encode_mouse(&input).unwrap(), b"\x1b[<0;26;42m");
}

async fn next_transport(actor: &mut TerminalActor) -> TerminalEvent {
    tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            match actor.next_event().await.unwrap() {
                TerminalEvent::FrameReady | TerminalEvent::ShittyUiRevision => {}
                event => return event,
            }
        }
    })
    .await
    .expect("no terminal reply")
}

#[tokio::test]
async fn resize_writes_new_dimensions_without_waiting_for_more_output() {
    // The very first probe can precede the connected view's first layout.
    let mut actor = TerminalActor::spawn_with_token(80, 24, 17, 39, 100, "test".into()).unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?2048h"))
        .await
        .unwrap();
    assert_eq!(
        next_transport(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x1b[48;24;80;936;1360t".to_vec())
    );
    actor.resize(30, 90, 12, 24).await.unwrap();
    assert_eq!(
        next_transport(&mut actor).await,
        TerminalEvent::WindowChange {
            rows: 30,
            cols: 90,
            pixel_width: 1080,
            pixel_height: 720
        }
    );
    assert_eq!(
        next_transport(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x1b[48;30;90;720;1080t".to_vec())
    );
    actor
        .feed(Bytes::from_static(b"\x1b[?2048l"))
        .await
        .unwrap();
    actor.resize(25, 90, 12, 24).await.unwrap();
    assert!(matches!(
        next_transport(&mut actor).await,
        TerminalEvent::WindowChange { .. }
    ));
    actor.feed(Bytes::from_static(b"\x1b[5n")).await.unwrap();
    assert_eq!(
        next_transport(&mut actor).await,
        TerminalEvent::TransportWrite(b"\x1b[0n".to_vec())
    );
    actor.close().await.unwrap();
}
