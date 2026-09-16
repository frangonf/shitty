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
fn freezes_a_completed_semantic_command_as_logical_output() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();

    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07printf hi\x1b]133;C\x07\r\nh\xc3\xa9llo \xe7\x95\x8c\r\n\x1b]133;D;7\x07",
    );

    let blocks = engine.completed_blocks();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].id, 1);
    assert_eq!(blocks[0].command, "printf hi");
    assert_eq!(blocks[0].output, vec!["héllo 界"]);
    assert_eq!(blocks[0].exit_status, Some(7));
}

#[test]
fn preserves_leading_spaces_in_rendered_command_input() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07  echo hidden\x1b]133;C\x07\r\nhidden\r\n\x1b]133;D;0\x07",
    );

    assert_eq!(engine.completed_blocks()[0].command, "  echo hidden");
}

#[test]
fn captures_multiline_input_without_continuation_prompts() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();

    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07printf 'one\r\n\x1b]133;P;k=c\x07> \x1b]133;B\x07two'\x1b]133;C\x07\r\none\r\ntwo\r\n\x1b]133;D;0\x07",
    );

    assert_eq!(engine.completed_blocks()[0].command, "printf 'one\ntwo'");
}

#[test]
fn records_the_working_directory_where_the_command_started() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();

    engine.feed(
        b"\x1b]7;file://server/home/fran/My%20Project\x07\x1b]133;A\x07$ \x1b]133;B\x07pwd\x1b]133;C\x07\r\n/home/fran/My Project\r\n\x1b]133;D;0\x07",
    );

    assert_eq!(
        engine.completed_blocks()[0].working_directory.as_deref(),
        Some("/home/fran/My Project")
    );
}

#[test]
fn ignores_nested_prompt_markers_while_a_command_is_executing() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();

    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07outer\x1b]133;C\x07\r\nbefore\r\n\x1b]133;A\x07nested$ \x1b]133;B\x07after\r\n\x1b]133;D;0\x07",
    );

    let blocks = engine.completed_blocks();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].command, "outer");
    assert_eq!(blocks[0].exit_status, Some(0));
}

#[test]
fn preserves_intentional_blank_logical_output_lines() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07printf\x1b]133;C\x07\r\n\r\nhello\r\n\x1b]133;D;0\x07",
    );

    assert_eq!(engine.completed_blocks()[0].output, ["", "hello"]);
}

#[test]
fn preserves_leading_spaces_in_completed_output() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07printf\x1b]133;C\x07\r\n  indented\r\n\x1b]133;D;0\x07",
    );

    assert!(
        engine.completed_blocks()[0]
            .output
            .iter()
            .any(|line| line == "  indented")
    );
}

#[test]
fn completes_empty_output_once_when_finish_markers_repeat() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine
        .feed(b"\x1b]133;A\x07$ \x1b]133;B\x07true\x1b]133;C\x07\x1b]133;D;0\x07\x1b]133;D;0\x07");

    assert_eq!(engine.completed_blocks().len(), 1);
    assert!(engine.completed_blocks()[0].output.is_empty());
}

#[test]
fn completed_output_remains_immutable_after_a_later_clear() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine
        .feed(b"\x1b]133;A\x07$ \x1b]133;B\x07echo kept\x1b]133;C\x07\r\nkept\r\n\x1b]133;D;0\x07");
    let completed = engine.completed_blocks()[0].clone();

    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07clear\x1b]133;C\x07\x1b[2J\x1b[H\x1b]133;D;0\x07");

    assert_eq!(engine.completed_blocks()[0], completed);
}

#[test]
fn repeated_command_start_recovers_the_previous_block_with_unknown_status() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();

    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07echo first\x1b]133;C\x07\r\npartial\r\n\x1b]133;C\x07\r\nsecond\r\n\x1b]133;D;0\x07",
    );

    let blocks = engine.completed_blocks();
    assert_eq!(blocks.len(), 2);
    assert_eq!(blocks[0].command, "echo first");
    assert_eq!(blocks[0].exit_status, None);
    assert!(blocks[0].output.iter().any(|line| line.contains("partial")));
    assert_eq!(blocks[1].exit_status, Some(0));
}

#[test]
fn excludes_alternate_screen_contents_from_completed_output() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07nvim\x1b]133;C\x07\r\nbefore\r\n\x1b[?1049hALT SCREEN\x1b[?1049lafter\r\n\x1b]133;D;0\x07",
    );

    let output = &engine.completed_blocks()[0].output;
    assert!(output.iter().any(|line| line.contains("before")));
    assert!(output.iter().any(|line| line.contains("after")));
    assert!(output.iter().all(|line| !line.contains("ALT SCREEN")));
}

#[test]
fn freezes_output_that_scrolled_beyond_the_active_page() {
    let mut engine = GhosttyEngine::new(24, 5, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07seq 1 20\x1b]133;C\x07\r\n");
    for line in 1..=20 {
        engine.feed(format!("line-{line}\r\n").as_bytes());
    }
    engine.feed(b"\x1b]133;D;0\x07");

    let output = &engine.completed_blocks()[0].output;
    assert!(output.iter().any(|line| line == "line-1"));
    assert!(output.iter().any(|line| line == "line-20"));
}

#[test]
fn freezes_reflowed_output_as_unwrapped_logical_lines() {
    let mut engine = GhosttyEngine::new(8, 5, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07long\x1b]133;C\x07\r\nabcdefghijk");

    engine.resize(6, 6, 8, 16).unwrap();
    engine.feed(b"\x1b]133;D;0\x07");

    assert_eq!(engine.completed_blocks()[0].output, vec!["abcdefghijk"]);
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
