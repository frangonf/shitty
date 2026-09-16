use shitty_lib::blocks::BlockStore;

#[test]
fn evicts_oldest_completed_blocks_at_the_history_limit() {
    let mut store = BlockStore::default();

    for index in 0..201 {
        store.push(format!("command-{index}"), Vec::new(), None, Some(0));
    }

    assert_eq!(store.completed().len(), 200);
    assert_eq!(store.completed()[0].command, "command-1");
    assert_eq!(store.completed()[199].command, "command-200");
}

#[test]
fn bounds_each_completed_block_without_splitting_unicode() {
    let mut store = BlockStore::default();
    let oversized = "é".repeat(600_000);

    store.push("large".to_owned(), vec![oversized], None, Some(0));

    let output = &store.completed()[0].output;
    let bytes = output.iter().map(String::len).sum::<usize>() + output.len().saturating_sub(1);
    assert!(bytes <= 1024 * 1024);
    assert_eq!(
        output.first().map(String::as_str),
        Some("… output truncated …")
    );
    assert!(output.last().is_some_and(|line| line.ends_with('é')));
}

#[test]
fn bounds_each_completed_block_by_logical_line_count() {
    let mut store = BlockStore::default();

    store.push(
        "many-lines".to_owned(),
        vec![String::new(); 2_500],
        None,
        Some(0),
    );

    let output = &store.completed()[0].output;
    assert_eq!(output.len(), 2_000);
    assert_eq!(
        output.first().map(String::as_str),
        Some("… output truncated …")
    );
}

#[test]
fn bounds_total_completed_logical_lines() {
    let mut store = BlockStore::default();
    for index in 0..6 {
        store.push(
            format!("command-{index}"),
            vec![String::new(); 2_000],
            None,
            Some(0),
        );
    }

    assert_eq!(store.completed().len(), 5);
    assert_eq!(store.completed()[0].command, "command-1");
}

#[test]
fn bounds_total_completed_output_history() {
    let mut store = BlockStore::default();
    for index in 0..9 {
        store.push(
            format!("command-{index}"),
            vec!["x".repeat(1024 * 1024)],
            None,
            Some(0),
        );
    }

    assert_eq!(store.completed().len(), 8);
    assert_eq!(store.completed()[0].command, "command-1");
}

#[test]
fn bounds_stored_command_text_at_a_unicode_boundary() {
    let mut store = BlockStore::default();

    store.push("é".repeat(40_000), Vec::new(), None, Some(0));

    let command = &store.completed()[0].command;
    assert!(command.len() <= 64 * 1024);
    assert!(command.ends_with('…'));
}
