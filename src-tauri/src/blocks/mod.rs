//! Rust-owned semantic feed for the ShittyUI conversation workspace.
//!
//! Ghostty remains the only mutable terminal model. The engine derives feed
//! items from OSC 133 semantic state; this store owns stable ID allocation and
//! the bounded, immutable completed items (commands and shell output). The
//! active editing/running block lives in the engine and is appended to the
//! snapshot on demand, so a block keeps one identity across its lifecycle.

/// Version of the frontend-facing semantic snapshot contract. Bump together
/// with `src/shittyui/core/semanticSnapshot.ts` on any breaking change.
pub const SNAPSHOT_VERSION: u8 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Editing,
    Running,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandBlock {
    pub id: u64,
    pub phase: Phase,
    pub command: String,
    /// Unicode code-point offset of the editing cursor within `command`.
    pub cursor_offset: Option<usize>,
    pub output: Vec<String>,
    pub working_directory: Option<String>,
    pub exit_status: Option<i32>,
    /// Elapsed time between command and finish markers observed by this client.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    pub command_truncated: bool,
    pub output_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellOutputBlock {
    pub id: u64,
    pub output: Vec<String>,
    pub output_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FeedItem {
    Command(CommandBlock),
    ShellOutput(ShellOutputBlock),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Integration {
    /// No valid integrated prompt has been observed yet.
    Pending,
    /// The primary screen is presented as the ShittyUI conversation feed.
    Active,
    /// Semantic integration is known to have failed; present Terminal.
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShittyUiSnapshot {
    pub version: u8,
    pub revision: u64,
    pub integration: Integration,
    pub items: Vec<FeedItem>,
}

/// The optional retained range references immutable items in this session only.
/// A client without a matching base requests a full snapshot by omitting the cursor.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticUpdate {
    #[serde(flatten)]
    pub snapshot: ShittyUiSnapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retained: Option<(u64, u64)>,
}

impl FeedItem {
    #[must_use]
    pub fn id(&self) -> u64 {
        match self {
            Self::Command(item) => item.id,
            Self::ShellOutput(item) => item.id,
        }
    }
}

const MAX_ITEMS: usize = 200;
const MAX_COMMAND_BYTES: usize = 64 * 1024;
const MAX_BLOCK_OUTPUT_BYTES: usize = 1024 * 1024;
const MAX_BLOCK_OUTPUT_LINES: usize = 2_000;
const MAX_TOTAL_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_OUTPUT_LINES: usize = 10_000;
const TRUNCATION_LINE: &str = "… output truncated …";

/// Bounded chronological feed store for completed commands and shell output.
///
/// Eviction applies to the whole item pool: a long stream of unattributed
/// output evicts the oldest completed commands just like a long command
/// history evicts itself. Completed items are immutable once pushed.
#[derive(Debug, Default)]
pub struct BlockStore {
    next_id: u64,
    items: Vec<FeedItem>,
    total_output_bytes: usize,
    total_output_lines: usize,
}

impl BlockStore {
    /// Reserves a stable session-local ID before a block is visible.
    #[must_use]
    pub fn allocate_id(&mut self) -> u64 {
        self.next_id = self.next_id.wrapping_add(1).max(1);
        self.next_id
    }

    /// Freezes a completed command into the feed. Bounds are applied here so
    /// the store stays the single authority on immutability and eviction.
    pub fn push_completed(&mut self, mut block: CommandBlock) {
        let (command, command_truncated) = bounded_command(block.command);
        let (output, output_truncated) = bounded_output(block.output);
        block.phase = Phase::Completed;
        block.command = command;
        block.cursor_offset = None;
        block.command_truncated |= command_truncated;
        block.output = output;
        block.output_truncated |= output_truncated;
        self.account(&block.output);
        self.items.push(FeedItem::Command(block));
        self.evict();
    }

    /// Stores primary-screen output that cannot be attributed to one command.
    #[must_use]
    pub fn push_shell_output(&mut self, output: Vec<String>) -> u64 {
        let id = self.allocate_id();
        let (output, output_truncated) = bounded_output(output);
        self.account(&output);
        self.items.push(FeedItem::ShellOutput(ShellOutputBlock {
            id,
            output,
            output_truncated,
        }));
        self.evict();
        id
    }

    #[must_use]
    pub fn items(&self) -> &[FeedItem] {
        &self.items
    }

    /// Completed commands in feed order. Editing and running blocks never
    /// enter the store, so every stored command item is completed.
    #[must_use]
    pub fn completed(&self) -> Vec<&CommandBlock> {
        self.items
            .iter()
            .filter_map(|item| match item {
                FeedItem::Command(block) => Some(block),
                FeedItem::ShellOutput(_) => None,
            })
            .collect()
    }

    fn account(&mut self, output: &[String]) {
        self.total_output_bytes = self.total_output_bytes.saturating_add(output_size(output));
        self.total_output_lines = self.total_output_lines.saturating_add(output.len());
    }

    fn evict(&mut self) {
        while self.items.len() > MAX_ITEMS
            || (self.items.len() > 1
                && (self.total_output_bytes > MAX_TOTAL_OUTPUT_BYTES
                    || self.total_output_lines > MAX_TOTAL_OUTPUT_LINES))
        {
            let removed = self.items.remove(0);
            let output = match removed {
                FeedItem::Command(block) => block.output,
                FeedItem::ShellOutput(block) => block.output,
            };
            self.total_output_bytes = self.total_output_bytes.saturating_sub(output_size(&output));
            self.total_output_lines = self.total_output_lines.saturating_sub(output.len());
        }
    }
}

#[must_use]
pub fn bounded_command(mut command: String) -> (String, bool) {
    const MARKER: &str = "…";
    if command.len() <= MAX_COMMAND_BYTES {
        return (command, false);
    }
    let mut end = MAX_COMMAND_BYTES - MARKER.len();
    while !command.is_char_boundary(end) {
        end -= 1;
    }
    let truncated = true;
    command.truncate(end);
    command.push_str(MARKER);
    (command, truncated)
}

#[must_use]
fn output_size(output: &[String]) -> usize {
    output.iter().map(String::len).sum::<usize>() + output.len().saturating_sub(1)
}

/// Bounds logical output lines by line count and bytes without splitting
/// graphemes. Keeps the tail so the live stream stays close to the prompt.
#[must_use]
pub fn bounded_output(mut output: Vec<String>) -> (Vec<String>, bool) {
    let mut truncated = false;
    if output.len() > MAX_BLOCK_OUTPUT_LINES {
        truncated = true;
        let keep_from = output.len() - (MAX_BLOCK_OUTPUT_LINES - 1);
        let mut kept = Vec::with_capacity(MAX_BLOCK_OUTPUT_LINES);
        kept.push(TRUNCATION_LINE.to_owned());
        kept.extend(output.drain(keep_from..));
        output = kept;
    }

    let size = output_size(&output);
    if size > MAX_BLOCK_OUTPUT_BYTES {
        truncated = true;
        let mut remaining = MAX_BLOCK_OUTPUT_BYTES - TRUNCATION_LINE.len() - 1;
        let mut kept = Vec::new();
        for line in output.into_iter().rev() {
            let separator = usize::from(!kept.is_empty());
            if line.len() + separator <= remaining {
                remaining -= line.len() + separator;
                kept.push(line);
                continue;
            }
            if kept.is_empty() && remaining > 0 {
                let mut start = line.len().saturating_sub(remaining);
                while !line.is_char_boundary(start) {
                    start += 1;
                }
                kept.push(line[start..].to_owned());
            }
            break;
        }
        kept.reverse();
        kept.insert(0, TRUNCATION_LINE.to_owned());
        output = kept;
    }
    (output, truncated)
}
