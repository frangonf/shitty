use shitty_lib::blocks::{FeedItem, Integration, Phase, ShittyUiSnapshot};
use shitty_lib::engine::ghostty::GhosttyEngine;
use shitty_lib::engine::snapshot::{FLAG_BOLD, FLAG_ITALIC, FLAG_SPACER_TAIL, FLAG_WIDE, Snapshot};

const COLS: u16 = 32;
const ROWS: u16 = 8;
const PI_REGULAR_VT: &[u8] = include_bytes!("../../test-fixtures/vt/pi-regular.vt");
const PI_REGULAR_SNAPSHOT: &[u8] =
    include_bytes!("../../test-fixtures/vt/pi-regular.snapshot-v1.bin");

fn replay(chunks: impl IntoIterator<Item = &'static [u8]>) -> (Snapshot, ShittyUiSnapshot) {
    let mut engine = GhosttyEngine::new(COLS, ROWS, 64).expect("create fixture terminal");
    for chunk in chunks {
        engine.feed(chunk);
    }
    let frame = engine.snapshot().expect("snapshot fixture terminal");
    (frame, engine.semantic_snapshot())
}

fn row_text(snapshot: &Snapshot, row: u16) -> String {
    let start = usize::from(row) * usize::from(snapshot.cols);
    let end = start + usize::from(snapshot.cols);
    snapshot.cells[start..end]
        .iter()
        .enumerate()
        .filter_map(|(offset, _)| {
            snapshot
                .grapheme_at(start + offset)
                .expect("fixture contains valid graphemes")
                .first()
                .copied()
        })
        .collect::<String>()
        .trim_end()
        .to_owned()
}

#[test]
fn regular_pi_fixture_preserves_live_primary_screen_state() {
    let (frame, semantic) = replay([PI_REGULAR_VT]);

    assert_eq!(frame.encode(), PI_REGULAR_SNAPSHOT);
    assert_eq!((frame.cols, frame.rows), (COLS, ROWS));
    assert!(!frame.alt_screen);
    assert!(!frame.mouse_tracking);
    assert_eq!((frame.cursor_x, frame.cursor_y), (7, 4));
    assert!(frame.scroll_y > 0, "fixture must retain real scrollback");

    assert_eq!(row_text(&frame, 0), "Pi regular");
    assert_eq!(row_text(&frame, 1), "assistant: ready");
    assert_eq!(row_text(&frame, 2), "tool: tests passed");
    assert_eq!(row_text(&frame, 3), "wide: 界");
    assert_eq!(row_text(&frame, 4), "> draft text");
    assert_eq!(row_text(&frame, 5), "status: working");
    assert!(frame.cells[0].flags & FLAG_BOLD != 0);
    assert!(frame.cells[5 * usize::from(COLS)].flags & FLAG_ITALIC != 0);
    let wide = 3 * usize::from(COLS) + 6;
    assert!(frame.cells[wide].flags & FLAG_WIDE != 0);
    assert!(frame.cells[wide + 1].flags & FLAG_SPACER_TAIL != 0);

    assert_eq!(semantic.integration, Integration::Active);
    assert_eq!(semantic.items.len(), 1);
    let FeedItem::Command(running) = &semantic.items[0] else {
        panic!("expected one running Pi command");
    };
    assert_eq!(running.phase, Phase::Running);
    assert_eq!(running.command, "pi --tui-mode regular");
    assert!(running.output.iter().any(|line| line == "assistant: ready"));
    assert!(running.output.iter().all(|line| !line.contains("obsolete")));
}

#[test]
fn regular_pi_fixture_is_independent_of_transport_chunk_boundaries() {
    let (expected_frame, expected_semantic) = replay([PI_REGULAR_VT]);

    for split in 1..PI_REGULAR_VT.len() {
        let (frame, semantic) = replay([&PI_REGULAR_VT[..split], &PI_REGULAR_VT[split..]]);
        assert_eq!(
            frame, expected_frame,
            "frame differed at byte split {split}"
        );
        assert_eq!(
            semantic.integration, expected_semantic.integration,
            "integration differed at byte split {split}"
        );
        assert_eq!(
            semantic.items, expected_semantic.items,
            "feed items differed at byte split {split}"
        );
    }

    let (bytewise_frame, bytewise_semantic) =
        replay(PI_REGULAR_VT.iter().map(std::slice::from_ref));
    assert_eq!(bytewise_frame, expected_frame);
    assert_eq!(bytewise_semantic.integration, expected_semantic.integration);
    assert_eq!(bytewise_semantic.items, expected_semantic.items);
}
