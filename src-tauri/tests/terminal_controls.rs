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

#[test]
fn keyboard_follows_the_active_screen_and_negotiated_flags() {
    use shitty_lib::engine::ghostty::{KeyAction, KeyCode, KeyInput};
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    let mut input = KeyInput {
        code: KeyCode::Character('j'),
        action: KeyAction::Press,
        modifiers: KeyModifiers {
            shift: true,
            ..Default::default()
        },
        text: Some("J".into()),
        unshifted: Some('j'),
    };
    assert_eq!(engine.encode_key(&input).unwrap(), b"J");
    // Disambiguation alone keeps shifted text printable for shell editing.
    engine.feed(b"\x1b[>1u");
    assert_eq!(engine.encode_key(&input).unwrap(), b"J");
    engine.feed(b"\x1b[<u");
    engine.feed(b"\x1b[?u\x1b[>31u\x1b[?u");
    assert_eq!(replies(&engine), "\x1b[?0u\x1b[?31u");
    assert_eq!(engine.encode_key(&input).unwrap(), b"\x1b[106:74;2;74u");
    input.action = KeyAction::Repeat;
    assert_eq!(engine.encode_key(&input).unwrap(), b"\x1b[106:74;2:2;74u");
    input.action = KeyAction::Release;
    assert_eq!(engine.encode_key(&input).unwrap(), b"\x1b[106:74;2:3u");
    engine.feed(b"\x1b[?1049h");
    assert!(engine.encode_key(&input).unwrap().is_empty());
    engine.feed(b"\x1b[?1049l");
    input.modifiers = KeyModifiers {
        control: true,
        alt: true,
        meta: true,
        caps_lock: true,
        num_lock: true,
        ..Default::default()
    };
    assert_eq!(engine.encode_key(&input).unwrap(), b"\x1b[106;207:3u");
    engine.feed(b"\x1b[<u");
    assert!(engine.encode_key(&input).unwrap().is_empty());
    // Composition commits are text, even when the application requests every key.
    engine.feed(b"\x1b[>31u");
    assert_eq!(engine.encode_text("漢字"), "漢字".as_bytes());
}

#[test]
fn accessory_taps_are_atomic_and_modifier_keys_are_mode_aware() {
    use serde_json::json;
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    let key = |kind, action| {
        serde_json::from_value(json!({
            "code": { "kind": kind },
            "action": action,
            "modifiers": {
                "shift": false, "alt": false, "control": false, "meta": false,
                "capsLock": false, "numLock": false
            },
            "text": null, "unshifted": null
        }))
        .unwrap()
    };
    let enter = key("enter", "tap");
    let shift = key("shiftRight", "release");
    assert_eq!(engine.encode_key(&enter).unwrap(), b"\r");
    assert!(engine.encode_key(&shift).unwrap().is_empty());
    engine.feed(b"\x1b[>9u");
    assert_eq!(engine.encode_key(&enter).unwrap(), b"\x1b[13u");
    engine.feed(b"\x1b[>31u");
    assert_eq!(engine.encode_key(&enter).unwrap(), b"\x1b[13u\x1b[13;1:3u");
    assert_eq!(engine.encode_key(&shift).unwrap(), b"\x1b[57447;1:3u");
    assert_eq!(
        engine.encode_key(&key("numpadEnter", "press")).unwrap(),
        b"\x1b[57414u"
    );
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
