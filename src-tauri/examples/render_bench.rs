//! Emit bounded, synthetic Ghostty frame sequences for the browser benchmark.
//! Keep fixture generation, JSON and file I/O outside the timed regions.
use std::fmt::Write as _;
use std::time::Instant;

use serde_json::json;
use shitty_lib::engine::ghostty::GhosttyEngine;
use shitty_lib::engine::snapshot::ROW_DIRTY;

const WARMUP: usize = 32;
const SAMPLES: usize = 160;
const CORPUS: usize = 8;

fn update(mode: &str, cols: u16, rows: u16, frame: usize) -> String {
    let mut output = String::new();
    let line = |row: u16| {
        let color = 31 + (frame + usize::from(row)) % 6;
        let token = format!(" {frame:04} {row:03} 界 e\u{301}");
        format!(
            "\x1b[{color}m{token}\x1b[m{}",
            "x".repeat(usize::from(cols) - 16)
        )
    };
    match mode {
        "edit" => write!(output, "\x1b[2;1H{}", line(2)).unwrap(),
        "scroll" => write!(output, "\r\n{}", line(rows)).unwrap(),
        "repaint" => {
            for row in 1..=rows {
                write!(output, "\x1b[{row};1H{}", line(row)).unwrap();
            }
        }
        _ => unreachable!(),
    }
    output
}

fn linux_rss_bytes() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    let line = status.lines().find(|line| line.starts_with("VmRSS:"))?;
    Some(line.split_whitespace().nth(1)?.parse::<u64>().ok()? * 1024)
}

fn main() {
    for (cols, rows, dpr) in [(40, 28, 2.5), (120, 42, 1.0)] {
        for mode in ["edit", "scroll", "repaint"] {
            let mut vt = GhosttyEngine::new(cols, rows, 10_000).unwrap();
            vt.feed(b"\x1b[?25l");
            vt.feed(update("repaint", cols, rows, 0).as_bytes());
            let mut samples = Vec::with_capacity(SAMPLES);
            let mut frames = Vec::with_capacity(CORPUS);
            let mut rss_warm = None;
            let mut rows_damaged = 0;
            for step in 0..(SAMPLES + WARMUP) {
                let input = update(mode, cols, rows, step);
                let start = Instant::now();
                vt.feed(input.as_bytes());
                let fed = Instant::now();
                let snapshot = vt.snapshot().unwrap();
                let captured = Instant::now();
                let bytes = snapshot.encode();
                let encoded = Instant::now();
                if step + 1 == WARMUP {
                    rss_warm = linux_rss_bytes();
                }
                if step < WARMUP {
                    continue;
                }
                let dirty = snapshot
                    .row_meta
                    .iter()
                    .filter(|r| snapshot.full_damage || r.flags & ROW_DIRTY != 0)
                    .count();
                assert!(dirty > 0, "benchmark frame had no damage");
                rows_damaged += dirty;
                samples.push([
                    (fed - start).as_nanos(),
                    (captured - fed).as_nanos(),
                    (encoded - captured).as_nanos(),
                ]);
                if frames.len() < CORPUS {
                    frames.push(bytes);
                }
            }
            if mode == "edit" {
                assert!(
                    rows_damaged < SAMPLES * usize::from(rows),
                    "incremental edits became full repaints"
                );
            }
            let rss_end = linux_rss_bytes();
            println!(
                "{}",
                json!({
                  "mode":mode, "cols":cols,"rows":rows,"dpr":dpr,"nativeNs":samples,
                  "nativeProfile": if cfg!(debug_assertions) {"debug"} else {"optimized"},
                  "rssWarmBytes":rss_warm,"rssEndBytes":rss_end,"frames":frames,
                  "damagedRows":rows_damaged as f64 / SAMPLES as f64
                })
            );
        }
    }
}
