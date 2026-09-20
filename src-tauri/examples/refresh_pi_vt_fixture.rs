use std::fs;
use std::path::PathBuf;

use shitty_lib::engine::ghostty::GhosttyEngine;

const COLS: u16 = 32;
const ROWS: u16 = 8;
const MAX_SCROLLBACK: usize = 64;

fn main() {
    let fixture_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/vt");
    let vt_path = fixture_root.join("pi-regular.vt");
    let snapshot_path = fixture_root.join("pi-regular.snapshot-v1.bin");
    let vt = fs::read(&vt_path).expect("read sanitized Pi VT fixture");
    let mut engine =
        GhosttyEngine::new(COLS, ROWS, MAX_SCROLLBACK).expect("create fixture terminal");
    engine.feed(&vt);
    let snapshot = engine
        .snapshot()
        .expect("snapshot sanitized Pi VT fixture")
        .encode();
    fs::write(&snapshot_path, snapshot).expect("write versioned Pi snapshot fixture");
    println!("updated {}", snapshot_path.display());
}
