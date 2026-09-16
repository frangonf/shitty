use shitty_lib::engine::ghostty::{
    EngineEffect, GhosttyEngine, KeyAction, KeyCode, KeyInput, KeyModifiers, MouseAction,
    MouseButton, MouseInput, ViewportScroll,
};
use shitty_lib::engine::snapshot::{FLAG_SPACER_TAIL, FLAG_WIDE};

#[test]
fn snapshots_unicode_wide_cells_and_combining_marks() {
    let mut engine = GhosttyEngine::new(8, 2, 100).unwrap();
    for chunk in [
        b"A\xe7".as_slice(),
        b"\x95\x8ce".as_slice(),
        b"\xcc\x81".as_slice(),
    ] {
        engine.feed(chunk);
    }

    let snapshot = engine.snapshot().unwrap();

    assert_eq!(snapshot.grapheme_at(0).unwrap(), vec!['A']);
    assert_eq!(snapshot.grapheme_at(1).unwrap(), vec!['界']);
    assert_ne!(snapshot.cells[1].flags & FLAG_WIDE, 0);
    assert_ne!(snapshot.cells[2].flags & FLAG_SPACER_TAIL, 0);
    assert_eq!(snapshot.grapheme_at(3).unwrap(), vec!['e', '\u{301}']);
}

#[test]
fn forwards_terminal_query_responses_to_the_transport() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();

    engine.feed(b"\x1b[5n");

    assert!(
        engine
            .take_effects()
            .iter()
            .any(|effect| matches!(effect, EngineEffect::PtyWrite(bytes) if bytes == b"\x1b[0n"))
    );
}

#[test]
fn bounds_untrusted_remote_titles_before_emitting_them() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    let title = "x".repeat(2_000);
    engine.feed(format!("\x1b]2;{title}\x07").as_bytes());

    let emitted = engine
        .take_effects()
        .into_iter()
        .find_map(|effect| match effect {
            EngineEffect::Title(title) => Some(title),
            _ => None,
        })
        .unwrap();

    assert!(emitted.len() <= 1_024);
}

#[test]
fn key_encoding_uses_the_current_application_cursor_mode() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.feed(b"\x1b[?1h");

    let bytes = engine
        .encode_key(&KeyInput {
            code: KeyCode::ArrowUp,
            action: KeyAction::Press,
            modifiers: KeyModifiers::default(),
            text: None,
            unshifted: None,
        })
        .unwrap();

    assert_eq!(bytes, b"\x1bOA");
}

#[test]
fn paste_uses_bracketed_mode_when_the_application_enables_it() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.feed(b"\x1b[?2004h");

    let bytes = engine.encode_paste("first\nsecond").unwrap();

    assert_eq!(bytes, b"\x1b[200~first\nsecond\x1b[201~");
}

#[test]
fn scrolls_the_primary_viewport_through_retained_history() {
    let mut engine = GhosttyEngine::new(8, 2, 100).unwrap();
    engine.feed(b"one\r\ntwo\r\nthree\r\nfour");
    let live = engine.snapshot().unwrap();

    assert!(engine.scroll_viewport(ViewportScroll::Delta(-1)).unwrap());
    let history = engine.snapshot().unwrap();
    assert_eq!(history.scroll_y + 1, live.scroll_y);
    assert_ne!(history.cells, live.cells);

    assert!(engine.scroll_viewport(ViewportScroll::Bottom).unwrap());
    assert_eq!(engine.snapshot().unwrap().scroll_y, live.scroll_y);
}

#[test]
fn alternate_screen_resize_preserves_cells_for_incremental_tui_repaints() {
    let mut engine = GhosttyEngine::new(8, 4, 100).unwrap();
    engine.feed(b"\x1b[?1049hkeep");

    engine.resize(5, 10, 8, 16).unwrap();
    let snapshot = engine.snapshot().unwrap();

    assert!(snapshot.alt_screen);
    assert_eq!(snapshot.grapheme_at(0).unwrap(), vec!['k']);
}

#[test]
fn focus_events_are_only_encoded_when_the_application_requests_them() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();

    assert!(engine.encode_focus(true).unwrap().is_empty());
    engine.feed(b"\x1b[?1004h");

    assert_eq!(engine.encode_focus(true).unwrap(), b"\x1b[I");
    assert_eq!(engine.encode_focus(false).unwrap(), b"\x1b[O");
}

#[test]
fn mouse_events_use_the_applications_tracking_format() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.resize(24, 80, 10, 20).unwrap();
    engine.feed(b"\x1b[?1000h\x1b[?1006h");

    let bytes = engine
        .encode_mouse(&MouseInput {
            action: MouseAction::Press,
            button: Some(MouseButton::Left),
            x: 15.0,
            y: 25.0,
            modifiers: KeyModifiers::default(),
            any_button_pressed: true,
        })
        .unwrap();

    assert_eq!(bytes, b"\x1b[<0;2;2M");
}
