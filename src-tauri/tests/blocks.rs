use shitty_lib::blocks::{BlockStore, CommandBlock, FeedItem, Phase};

fn command_block(id: u64, command: &str) -> CommandBlock {
    CommandBlock {
        id,
        phase: Phase::Running, // push_completed must force Completed
        command: command.to_owned(),
        cursor_offset: None,
        output: Vec::new(),
        working_directory: None,
        exit_status: Some(0),
        duration_ms: None,
        command_truncated: false,
        output_truncated: false,
    }
}

fn push(store: &mut BlockStore, command: &str) {
    let id = store.allocate_id();
    store.push_completed(command_block(id, command));
}

#[test]
fn evicts_oldest_completed_blocks_at_the_history_limit() {
    let mut store = BlockStore::default();

    for index in 0..201 {
        push(&mut store, &format!("command-{index}"));
    }

    assert_eq!(store.completed().len(), 200);
    assert_eq!(store.completed()[0].command, "command-1");
    assert_eq!(store.completed()[199].command, "command-200");
}

#[test]
fn bounds_each_completed_block_without_splitting_unicode() {
    let mut store = BlockStore::default();
    let oversized = "é".repeat(600_000);
    let id = store.allocate_id();

    store.push_completed(CommandBlock {
        output: vec![oversized],
        ..command_block(id, "large")
    });

    let output = &store.completed()[0].output;
    let bytes = output.iter().map(String::len).sum::<usize>() + output.len().saturating_sub(1);
    assert!(bytes <= 1024 * 1024);
    assert_eq!(
        output.first().map(String::as_str),
        Some("… output truncated …")
    );
    assert!(output.last().is_some_and(|line| line.ends_with('é')));
    assert!(store.completed()[0].output_truncated);
}

#[test]
fn bounds_each_completed_block_by_logical_line_count() {
    let mut store = BlockStore::default();
    let id = store.allocate_id();

    store.push_completed(CommandBlock {
        output: vec![String::new(); 2_500],
        ..command_block(id, "many-lines")
    });

    let output = &store.completed()[0].output;
    assert_eq!(output.len(), 2_000);
    assert_eq!(
        output.first().map(String::as_str),
        Some("… output truncated …")
    );
    assert!(store.completed()[0].output_truncated);
}

#[test]
fn bounds_total_completed_logical_lines() {
    let mut store = BlockStore::default();
    for index in 0..6 {
        let id = store.allocate_id();
        store.push_completed(CommandBlock {
            output: vec![String::new(); 2_000],
            ..command_block(id, &format!("command-{index}"))
        });
    }

    assert_eq!(store.completed().len(), 5);
    assert_eq!(store.completed()[0].command, "command-1");
}

#[test]
fn bounds_total_completed_output_history() {
    let mut store = BlockStore::default();
    for index in 0..9 {
        let id = store.allocate_id();
        store.push_completed(CommandBlock {
            output: vec!["x".repeat(1024 * 1024)],
            ..command_block(id, &format!("command-{index}"))
        });
    }

    assert_eq!(store.completed().len(), 8);
    assert_eq!(store.completed()[0].command, "command-1");
}

#[test]
fn bounds_stored_command_text_at_a_unicode_boundary() {
    let mut store = BlockStore::default();
    let id = store.allocate_id();

    store.push_completed(CommandBlock {
        command: "é".repeat(40_000),
        ..command_block(id, "")
    });

    let command = &store.completed()[0].command;
    assert!(command.len() <= 64 * 1024);
    assert!(command.ends_with('…'));
    assert!(store.completed()[0].command_truncated);
}

#[test]
fn push_completed_preserves_existing_truncation_evidence() {
    use shitty_lib::blocks::bounded_command;

    let mut store = BlockStore::default();
    let id = store.allocate_id();
    let (command, command_truncated) = bounded_command("é".repeat(40_000));
    assert!(command_truncated);

    store.push_completed(CommandBlock {
        command,
        command_truncated,
        output: vec!["… output truncated …".to_owned()],
        output_truncated: true,
        ..command_block(id, "")
    });

    let completed = store.completed()[0];
    assert!(completed.command_truncated);
    assert!(completed.output_truncated);
}

#[test]
fn push_completed_forces_the_completed_phase() {
    let mut store = BlockStore::default();
    let id = store.allocate_id();

    store.push_completed(command_block(id, "true"));

    assert_eq!(store.completed()[0].phase, Phase::Completed);
}

#[test]
fn allocates_stable_ids_before_completion() {
    let mut store = BlockStore::default();

    let editing = store.allocate_id();
    let running = store.allocate_id();
    store.push_completed(command_block(editing, "first"));
    store.push_completed(command_block(running, "second"));

    assert_eq!(store.completed()[0].id, editing);
    assert_eq!(store.completed()[1].id, running);
    assert_ne!(editing, running);
}

#[test]
fn stores_bounded_shell_output_items_with_their_own_ids() {
    let mut store = BlockStore::default();
    let command_id = store.allocate_id();
    store.push_completed(command_block(command_id, "ls"));

    let output_id = store.push_shell_output(vec!["motd".to_owned(), "".to_owned()]);

    let items = store.items();
    assert_eq!(items.len(), 2);
    let FeedItem::ShellOutput(shell) = &items[1] else {
        panic!("expected shell output item");
    };
    assert_eq!(shell.id, output_id);
    assert_eq!(shell.output, ["motd", ""]);
    assert!(!shell.output_truncated);
    assert_ne!(output_id, command_id);
}

#[test]
fn shell_output_items_share_the_item_and_byte_limits() {
    let mut store = BlockStore::default();
    for _ in 0..201 {
        let _ = store.push_shell_output(vec!["noise".to_owned()]);
    }

    assert_eq!(store.items().len(), 200);
    assert!(matches!(store.items()[0], FeedItem::ShellOutput(_)));

    let mut store = BlockStore::default();
    for _ in 0..9 {
        let _ = store.push_shell_output(vec!["x".repeat(1024 * 1024)]);
    }

    assert_eq!(store.items().len(), 8);
}

#[test]
fn empty_shell_output_is_stored_without_truncation_evidence() {
    let mut store = BlockStore::default();

    let _ = store.push_shell_output(Vec::new());

    let FeedItem::ShellOutput(shell) = &store.items()[0] else {
        panic!("expected shell output item");
    };
    assert!(shell.output.is_empty());
    assert!(!shell.output_truncated);
}

#[test]
fn completed_commands_and_shell_output_keep_chronological_order() {
    let mut store = BlockStore::default();
    let first = store.allocate_id();
    store.push_completed(command_block(first, "first"));
    let _ = store.push_shell_output(vec!["background".to_owned()]);
    let third = store.allocate_id();
    store.push_completed(command_block(third, "third"));

    assert!(matches!(store.items()[0], FeedItem::Command(_)));
    assert!(matches!(store.items()[1], FeedItem::ShellOutput(_)));
    assert!(matches!(store.items()[2], FeedItem::Command(_)));
}

#[test]
fn truncated_shell_output_marks_the_flag() {
    let mut store = BlockStore::default();

    let _ = store.push_shell_output(vec![String::new(); 5_000]);

    let FeedItem::ShellOutput(shell) = &store.items()[0] else {
        panic!("expected shell output item");
    };
    assert!(shell.output_truncated);
    assert_eq!(shell.output.len(), 2_000);
}

#[test]
fn serializes_the_tagged_camel_case_snapshot_contract() {
    use shitty_lib::blocks::{Integration, SNAPSHOT_VERSION, ShittyUiSnapshot};

    let mut store = BlockStore::default();
    let id = store.allocate_id();
    store.push_completed(CommandBlock {
        working_directory: Some("$HOME".to_owned()),
        ..command_block(id, "git status")
    });
    let _ = store.push_shell_output(vec!["motd".to_owned()]);
    let snapshot = ShittyUiSnapshot {
        version: SNAPSHOT_VERSION,
        revision: 7,
        integration: Integration::Active,
        items: store.items().to_vec(),
    };

    let value = serde_json::to_value(&snapshot).unwrap();

    assert_eq!(value["version"], 2);
    assert_eq!(value["revision"], 7);
    assert_eq!(value["integration"], "active");
    assert_eq!(value["items"][0]["kind"], "command");
    assert_eq!(value["items"][0]["phase"], "completed");
    assert_eq!(value["items"][0]["command"], "git status");
    assert_eq!(value["items"][0]["cursorOffset"], serde_json::Value::Null);
    assert_eq!(value["items"][0]["workingDirectory"], "$HOME");
    assert_eq!(value["items"][0]["exitStatus"], 0);
    assert_eq!(value["items"][0]["commandTruncated"], false);
    assert_eq!(value["items"][0]["outputTruncated"], false);
    assert_eq!(value["items"][1]["kind"], "shellOutput");
    assert_eq!(value["items"][1]["output"][0], "motd");
    assert_eq!(value["items"][1]["outputTruncated"], false);
}

#[test]
fn browser_example_matches_rust_command_history() {
    use shitty_lib::blocks::{Integration, SNAPSHOT_VERSION, ShittyUiSnapshot};
    let mut store = BlockStore::default();
    let results: &[(&str, &[&str], i32, u64)] = &[
        (
            "git status --short",
            &[" M src/clock.ts", " M test/clock.test.ts"],
            0,
            42,
        ),
        (
            "pnpm test",
            &[
                "FAIL test/clock.test.ts",
                "Expected 12:00 UTC, received 13:00 UTC",
                "1 failed · 36 passed",
            ],
            1,
            1250,
        ),
        (
            "git diff -- src/clock.ts",
            &["- return date.getHours()", "+ return date.getUTCHours()"],
            0,
            29,
        ),
        (
            "pnpm test",
            &["PASS test/clock.test.ts", "37 passed"],
            0,
            1190,
        ),
    ];
    for &(command, lines, status, duration) in results {
        let id = store.allocate_id();
        store.push_completed(CommandBlock {
            working_directory: Some("~/projects/world-clock".into()),
            output: lines.iter().map(|line| (*line).to_owned()).collect(),
            exit_status: Some(status),
            duration_ms: Some(duration),
            ..command_block(id, command)
        });
    }
    let snapshot = ShittyUiSnapshot {
        version: SNAPSHOT_VERSION,
        revision: 4,
        integration: Integration::Active,
        items: store.items().to_vec(),
    };
    let example: serde_json::Value =
        serde_json::from_str(include_str!("../../src/terminal/fixtures/commands.json")).unwrap();
    assert_eq!(serde_json::to_value(snapshot).unwrap(), example);
}
