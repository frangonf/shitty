use shitty_lib::engine::ghostty::{
    EngineEffect, GhosttyEngine, KeyAction, KeyCode, KeyInput, KeyModifiers, MouseAction,
    MouseButton, MouseInput, ViewportScroll,
};
use shitty_lib::engine::snapshot::{FLAG_SPACER_TAIL, FLAG_WIDE};

fn request_completion(engine: &mut GhosttyEngine) {
    engine
        .encode_key(&KeyInput {
            code: KeyCode::Tab,
            action: KeyAction::Press,
            modifiers: KeyModifiers::default(),
            text: None,
            unshifted: None,
        })
        .unwrap();
}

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
fn alt_enter_uses_the_private_zle_multiline_binding() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();

    let bytes = engine
        .encode_key(&KeyInput {
            code: KeyCode::Enter,
            action: KeyAction::Press,
            modifiers: KeyModifiers {
                alt: true,
                ..KeyModifiers::default()
            },
            text: None,
            unshifted: None,
        })
        .unwrap();

    assert_eq!(bytes, b"\x1b\r");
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
    assert!(blocks[0].duration_ms.is_some());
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
        b"\x1b]7;file://server/$HOME/My%20Project\x07\x1b]133;A\x07$ \x1b]133;B\x07pwd\x1b]133;C\x07\r\n/$HOME/My Project\r\n\x1b]133;D;0\x07",
    );

    assert_eq!(
        engine.completed_blocks()[0].working_directory.as_deref(),
        Some("/$HOME/My Project")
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

    assert_eq!(*engine.completed_blocks()[0], completed);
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
fn reveals_scrollback_when_the_viewport_gets_taller_and_narrower() {
    let mut engine = GhosttyEngine::new(5, 2, 10_000).unwrap();
    engine.feed(b"1A\r\n2B\r\n3C\r\n");

    engine.resize(4, 4, 8, 16).unwrap();

    let snapshot = engine.snapshot().unwrap();
    assert_eq!(snapshot.grapheme_at(0).unwrap(), vec!['1']);
    assert_eq!(snapshot.grapheme_at(4).unwrap(), vec!['2']);
    assert_eq!(snapshot.grapheme_at(8).unwrap(), vec!['3']);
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
fn command_completion_returns_the_viewport_to_the_prompt() {
    let mut engine = GhosttyEngine::new(8, 2, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;C\x07one\r\ntwo\r\nthree\r\nfour\r\n");

    assert!(engine.scroll_viewport(ViewportScroll::Delta(-2)).unwrap());
    let scrolled = engine.snapshot().unwrap();
    assert!(scrolled.scroll_y + u32::from(scrolled.rows) < scrolled.scroll_total);

    engine.feed(b"\x1b]133;D;0\x07");
    let finished = engine.snapshot().unwrap();
    assert_eq!(
        finished.scroll_y + u32::from(finished.rows),
        finished.scroll_total,
        "a completed command brings the prompt back into view"
    );
}

#[test]
fn snapshot_reports_scroll_bounds_for_bottom_detection() {
    let mut engine = GhosttyEngine::new(8, 2, 100).unwrap();
    engine.feed(b"one\r\ntwo\r\nthree\r\nfour");
    let live = engine.snapshot().unwrap();

    assert!(live.scroll_total > u32::from(live.rows));
    assert_eq!(
        live.scroll_y + u32::from(live.rows),
        live.scroll_total,
        "the live viewport ends at the bottom of the scrollable area"
    );

    engine.scroll_viewport(ViewportScroll::Delta(-1)).unwrap();
    let history = engine.snapshot().unwrap();
    assert_eq!(history.scroll_total, live.scroll_total);
    assert!(
        history.scroll_y + u32::from(history.rows) < history.scroll_total,
        "a scrolled viewport is above the bottom"
    );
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

#[test]
fn mouse_suppresses_motion_within_an_encoded_cell() {
    let mut engine = GhosttyEngine::new(80, 24, 100).unwrap();
    engine.resize(24, 80, 10, 20).unwrap();
    engine.feed(b"\x1b[?1003h\x1b[?1006h");
    let mut event = MouseInput {
        action: MouseAction::Press,
        button: Some(MouseButton::Left),
        x: 15.0,
        y: 25.0,
        modifiers: KeyModifiers::default(),
        any_button_pressed: true,
    };
    assert_eq!(engine.encode_mouse(&event).unwrap(), b"\x1b[<0;2;2M");
    event.action = MouseAction::Motion;
    event.x = 19.0;
    assert!(engine.encode_mouse(&event).unwrap().is_empty());
    event.x = 20.0;
    assert_eq!(engine.encode_mouse(&event).unwrap(), b"\x1b[<32;3;2M");
}

#[test]
fn reserves_an_editing_block_id_before_the_command_is_submitted() {
    use shitty_lib::blocks::{FeedItem, Integration, Phase};

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    assert_eq!(engine.semantic_snapshot().integration, Integration::Pending);

    engine.feed(b"\x1b]133;A\x07$ ");
    let snapshot = engine.semantic_snapshot();

    assert_eq!(snapshot.integration, Integration::Active);
    assert_eq!(snapshot.items.len(), 1);
    let FeedItem::Command(editing) = &snapshot.items[0] else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.phase, Phase::Editing);
    assert_eq!(editing.command, "");

    engine.feed(b"\x1b]133;B\x07git st");
    let running_id = match &engine.semantic_snapshot().items[0] {
        FeedItem::Command(block) => block.id,
        FeedItem::ShellOutput(_) => panic!("expected a command"),
    };
    engine.feed(b"atus\x1b]133;C\x07\r\n");
    let FeedItem::Command(running) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a running command");
    };
    assert_eq!(running.id, running_id);
    assert_eq!(running.phase, Phase::Running);
    assert_eq!(running.command, "git status");
}

#[test]
fn token_scoped_engine_ignores_untagged_agent_zones_while_a_command_runs() {
    use shitty_lib::blocks::{FeedItem, Phase};

    let mut engine = GhosttyEngine::with_token(40, 8, 100, "s3ss10n".to_owned()).unwrap();
    engine.feed(b"\x1b]133;A;shitty=s3ss10n\x07$ ");
    engine.feed(b"\x1b]133;B;shitty=s3ss10n\x07pi\r\n");
    engine.feed(b"\x1b]133;C;shitty=s3ss10n\x07");

    // Regular-mode Pi renders its own untagged OSC 133 zones on the primary screen.
    engine.feed(b"\x1b]133;A\x07\x1b]133;B\x07\x1b]133;C\x07banner\r\n");

    let snapshot = engine.semantic_snapshot();
    assert_eq!(snapshot.items.len(), 1, "agent zones must not mint blocks");
    let FeedItem::Command(running) = &snapshot.items[0] else {
        panic!("expected the running command");
    };
    assert_eq!(running.phase, Phase::Running);
    assert_eq!(running.command, "pi");

    engine.feed(b"\x1b]133;D;0;shitty=s3ss10n\x07");
    let snapshot = engine.semantic_snapshot();
    assert_eq!(snapshot.items.len(), 1);
    let FeedItem::Command(completed) = snapshot.items.last().unwrap() else {
        panic!("expected a completed command");
    };
    assert_eq!(completed.phase, Phase::Completed);
    assert_eq!(completed.command, "pi");
    assert_eq!(completed.exit_status, Some(0));
}

#[test]
fn mirrors_live_editing_after_the_prompt_enters_scrollback() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(20, 4, 100).unwrap();
    engine.feed(b"one\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\n");
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07echo hi");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "echo hi");
}

#[test]
fn mirrors_live_editing_without_owning_the_shell_buffer() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07git st");

    let revision = engine.semantic_revision();
    engine.feed(b"atus");
    let snapshot = engine.semantic_snapshot();

    assert!(snapshot.revision > revision);
    let shitty_lib::blocks::FeedItem::Command(editing) = &snapshot.items[0] else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "git status");
}

#[test]
fn exposes_the_editing_cursor_before_text_rendered_after_it() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07pwd\x1b[D\x1b[D");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "pwd");
    assert_eq!(editing.cursor_offset, Some(1));
}

#[test]
fn multiline_history_suggestions_do_not_become_completion_choices_without_tab() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07");
    // A previous Tab must not keep completion presentation enabled after the
    // user resumes normal text input. This redraw models a multiline zsh
    // history suggestion with the cursor after `echo `.
    request_completion(&mut engine);
    engine.encode_text("echo ");
    engine.feed(b"echo one\x1b[3D\x1b7\r\necho two\x1b8");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "echo one");
    assert_eq!(editing.cursor_offset, Some(5));
    assert!(
        editing.output.is_empty(),
        "history suggestion rows must not be exposed as tappable completions"
    );
}

#[test]
fn tab_does_not_turn_a_multiline_history_suffix_into_completion_choices() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07echo one\x1b[4D\x1b7\r\necho two\x1b8");
    request_completion(&mut engine);
    // Model zsh's redraw hook after Tab without changing the displayed
    // multiline history autosuggestion.
    engine.feed(b"\x1b]133;S;lines=1\x07");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "echo one");
    assert_eq!(editing.cursor_offset, Some(4));
    assert!(
        editing.output.is_empty(),
        "visible suggestion continuations must never become completion choices"
    );
}

#[test]
fn separates_tab_completion_rows_from_the_cursor_connected_input() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07cat");
    request_completion(&mut engine);
    // zsh keeps the editing cursor on the command while drawing completion
    // candidates on rows below it.
    engine.feed(b"\x1b7\r\nalpha.txt  beta.txt\r\ngamma.txt\x1b8");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "cat");
    assert_eq!(editing.cursor_offset, Some(3));
    assert_eq!(
        editing.output,
        ["alpha.txt  beta.txt", "gamma.txt"],
        "completion candidates remain visible without becoming command text"
    );
}

#[test]
fn bounds_large_live_completion_lists_without_growing_the_command() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 240, 500).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07cat");
    request_completion(&mut engine);
    engine.feed(b"\x1b7");
    for index in 0..150 {
        engine.feed(format!("\r\nchoice-{index}").as_bytes());
    }
    engine.feed(b"\x1b8");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "cat");
    assert_eq!(editing.output.len(), 101);
    assert_eq!(
        editing.output.last().map(String::as_str),
        Some("… completion list truncated …")
    );
    assert!(editing.output_truncated);
}

#[test]
fn clears_the_complete_editing_projection_after_zsh_erases_a_draft() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07cat brew file");
    engine.feed(b"\r\x1b[2C\x1b[K");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "");
    assert_eq!(editing.cursor_offset, Some(0));
}

#[test]
fn mirrors_multiline_editing_through_continuation_prompts() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07printf 'one\r\n\x1b]133;P;k=c\x07> \x1b]133;B\x07two'",
    );

    let shitty_lib::blocks::FeedItem::Command(editing) = &engine.semantic_snapshot().items[0]
    else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "printf 'one\ntwo'");
}

#[test]
fn mirrors_zle_multiline_input_without_treating_later_lines_as_completion() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07echo one\x1b]133;S;lines=2\x07\r\necho two");

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "echo one\necho two");
    assert_eq!(editing.cursor_offset, Some(17));
    assert!(editing.output.is_empty());
}

#[test]
fn preserves_blank_lines_between_continuation_inputs() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07one\r\n\x1b]133;P;k=c\x07> \x1b]133;B\x07\r\n\x1b]133;P;k=c\x07> \x1b]133;B\x07three",
    );

    let snapshot = engine.semantic_snapshot();
    let FeedItem::Command(editing) = snapshot.items.last().unwrap() else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "one\n\nthree");
}

#[test]
fn mirrors_unicode_editing() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed("\u{1b}]133;A\u{7}$ \u{1b}]133;B\u{7}echo héllo 界".as_bytes());

    let shitty_lib::blocks::FeedItem::Command(editing) = &engine.semantic_snapshot().items[0]
    else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "echo héllo 界");
}

#[test]
fn captures_submitted_text_after_the_cursor_position() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07printf hi\x1b[D\x1b[D\x1b[D");

    engine.feed(b"\x1b]133;C\x07\r\n");

    let shitty_lib::blocks::FeedItem::Command(running) = &engine.semantic_snapshot().items[0]
    else {
        panic!("expected a running command");
    };
    assert_eq!(running.command, "printf hi");

    engine.feed(b"hi\r\n\x1b]133;D;0\x07");
    assert_eq!(engine.completed_blocks()[0].command, "printf hi");
}

#[test]
fn streams_running_output_before_completion() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07seq 1 3\x1b]133;C\x07\r\nline-1\r\n");

    let FeedItem::Command(running) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a running command");
    };
    assert_eq!(running.phase, shitty_lib::blocks::Phase::Running);
    assert_eq!(running.output, ["line-1"]);

    engine.feed(b"line-2\r\n");
    let FeedItem::Command(running) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a running command");
    };
    assert_eq!(running.output, ["line-1", "line-2"]);

    engine.feed(b"line-3\r\n\x1b]133;D;0\x07");
    assert_eq!(
        engine.completed_blocks()[0].output,
        ["line-1", "line-2", "line-3"]
    );
}

#[test]
fn keeps_one_identity_through_completion_and_starts_the_next_editing_block() {
    use shitty_lib::blocks::{FeedItem, Phase};

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07echo hi");
    let editing = match &engine.semantic_snapshot().items[0] {
        FeedItem::Command(block) => block.id,
        FeedItem::ShellOutput(_) => panic!("expected a command"),
    };

    engine.feed(b"\x1b]133;C\x07\r\nhi\r\n\x1b]133;D;0\x07");
    let FeedItem::Command(completed) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a completed command");
    };
    assert_eq!(completed.id, editing);
    assert_eq!(completed.phase, Phase::Completed);
    assert_eq!(completed.exit_status, Some(0));

    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07");
    let items = &engine.semantic_snapshot().items;
    assert_eq!(items.len(), 2);
    let FeedItem::Command(next) = &items[1] else {
        panic!("expected the next editing command");
    };
    assert_ne!(next.id, editing);
    assert_eq!(next.phase, Phase::Editing);
}

#[test]
fn alternate_screen_contents_never_enter_the_running_item() {
    use shitty_lib::blocks::{FeedItem, Phase};

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07nvim\x1b]133;C\x07\r\nbefore\r\n\x1b[?1049hALT SCREEN",
    );

    let FeedItem::Command(running) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a running command");
    };
    assert_eq!(running.phase, Phase::Running);
    assert!(
        running
            .output
            .iter()
            .all(|line| !line.contains("ALT SCREEN"))
    );
    assert!(running.output.is_empty());

    engine.feed(b"\x1b[?1049lafter\r\n\x1b]133;D;0\x07");
    let output = &engine.completed_blocks()[0].output;
    assert!(output.iter().any(|line| line.contains("before")));
    assert!(output.iter().any(|line| line.contains("after")));
    assert!(output.iter().all(|line| !line.contains("ALT SCREEN")));
}

#[test]
fn repeated_prompt_markers_do_not_duplicate_the_editing_block() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;A\x07$ \x1b]133;B\x07");

    let items = &engine.semantic_snapshot().items;
    assert_eq!(items.len(), 1);
}

#[test]
fn command_start_without_prompt_or_input_still_starts_a_block() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;C\x07\r\nhi\r\n\x1b]133;D;0\x07");

    let blocks = engine.completed_blocks();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].command, "");
    // Without any integrated prompt the output region is not selectable
    // through Ghostty semantics; the bytes remain recoverable in Terminal.
    assert!(blocks[0].output.is_empty());
}

#[test]
fn command_finished_without_a_running_command_is_ignored() {
    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;D;0\x07");

    let snapshot = engine.semantic_snapshot();
    assert!(snapshot.items.is_empty());
    assert!(engine.completed_blocks().is_empty());
}

#[test]
fn startup_output_becomes_a_shell_output_item_at_the_first_prompt() {
    use shitty_lib::blocks::{FeedItem, Integration, Phase};

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"Welcome to Ubuntu\r\n");
    assert_eq!(engine.semantic_snapshot().integration, Integration::Pending);

    engine.feed(b"\x1b]133;A\x07$ ");

    let snapshot = engine.semantic_snapshot();
    assert_eq!(snapshot.integration, Integration::Active);
    let FeedItem::ShellOutput(startup) = &snapshot.items[0] else {
        panic!("expected startup shell output first");
    };
    assert!(
        startup
            .output
            .iter()
            .any(|line| line == "Welcome to Ubuntu")
    );
    let FeedItem::Command(editing) = &snapshot.items[1] else {
        panic!("expected the editing command after startup output");
    };
    assert_eq!(editing.phase, Phase::Editing);
}

#[test]
fn background_output_after_completion_becomes_a_shell_output_item() {
    use shitty_lib::blocks::{FeedItem, Phase};

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(
        b"\x1b]133;A\x07$ \x1b]133;B\x07echo first\x1b]133;C\x07\r\nfirst\r\n\x1b]133;D;0\x07",
    );
    engine.feed(b"job done\r\n");
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07");

    let items = &engine.semantic_snapshot().items;
    assert_eq!(items.len(), 3);
    let FeedItem::Command(completed) = &items[0] else {
        panic!("expected the completed command first");
    };
    assert_eq!(completed.phase, Phase::Completed);
    let FeedItem::ShellOutput(background) = &items[1] else {
        panic!("expected background shell output second");
    };
    assert!(background.output.iter().any(|line| line == "job done"));
    let FeedItem::Command(editing) = &items[2] else {
        panic!("expected the next editing command");
    };
    assert_eq!(editing.phase, Phase::Editing);
}

#[test]
fn cleared_primary_screen_during_execution_clears_running_output() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07clear\x1b]133;C\x07\r\nold\r\n");
    engine.feed(b"\x1b[2J\x1b[H");

    let FeedItem::Command(running) = &engine.semantic_snapshot().items[0] else {
        panic!("expected a running command");
    };
    assert!(running.output.is_empty());
}

#[test]
fn resize_reflow_keeps_the_editing_mirror_joined() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(8, 6, 100).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07abcdefghijk");

    engine.resize(6, 6, 8, 16).unwrap();

    let FeedItem::Command(editing) = &engine.semantic_snapshot().items[0] else {
        panic!("expected an editing command");
    };
    assert_eq!(editing.command, "abcdefghijk");
}

#[test]
fn does_not_resurrect_a_completed_block_when_the_next_prompt_repeats() {
    use shitty_lib::blocks::FeedItem;

    let mut engine = GhosttyEngine::new(40, 8, 100).unwrap();
    engine
        .feed(b"\x1b]133;A\x07$ \x1b]133;B\x07true\x1b]133;C\x07\x1b]133;D;0\x07\x1b]133;D;0\x07\x1b]133;A\x07$ \x1b]133;B\x07");

    let items = &engine.semantic_snapshot().items;
    assert_eq!(items.len(), 2);
    let FeedItem::Command(completed) = &items[0] else {
        panic!("expected the completed command");
    };
    assert_eq!(completed.exit_status, Some(0));
    let FeedItem::Command(editing) = &items[1] else {
        panic!("expected the editing command");
    };
    assert_ne!(editing.id, completed.id);
}
