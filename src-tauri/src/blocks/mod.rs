//! Immutable command blocks derived from Ghostty's OSC 133 semantic state.
//!
//! Ghostty remains the only mutable terminal model. The engine snapshots a
//! completed primary-screen command into logical, unwrapped lines at OSC 133 D;
//! alternate-screen contents never enter this store.

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandBlock {
    pub id: u64,
    pub command: String,
    pub output: Vec<String>,
    pub working_directory: Option<String>,
    pub exit_status: Option<i32>,
}

const MAX_COMPLETED_BLOCKS: usize = 200;
const MAX_COMMAND_BYTES: usize = 64 * 1024;
const MAX_BLOCK_OUTPUT_BYTES: usize = 1024 * 1024;
const MAX_BLOCK_OUTPUT_LINES: usize = 2_000;
const MAX_TOTAL_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_OUTPUT_LINES: usize = 10_000;
const TRUNCATION_LINE: &str = "… output truncated …";

#[derive(Debug, Default)]
pub struct BlockStore {
    next_id: u64,
    completed: Vec<CommandBlock>,
    total_output_bytes: usize,
    total_output_lines: usize,
    revision: u64,
}

impl BlockStore {
    pub fn push(
        &mut self,
        command: String,
        output: Vec<String>,
        working_directory: Option<String>,
        exit_status: Option<i32>,
    ) {
        self.next_id = self.next_id.wrapping_add(1).max(1);
        self.revision = self.revision.wrapping_add(1);
        let output = bounded_output(output);
        self.total_output_bytes += output_size(&output);
        self.total_output_lines += output.len();
        self.completed.push(CommandBlock {
            id: self.next_id,
            command: bounded_command(command),
            output,
            working_directory,
            exit_status,
        });
        while self.completed.len() > MAX_COMPLETED_BLOCKS
            || (self.completed.len() > 1
                && (self.total_output_bytes > MAX_TOTAL_OUTPUT_BYTES
                    || self.total_output_lines > MAX_TOTAL_OUTPUT_LINES))
        {
            let removed = self.completed.remove(0);
            self.total_output_bytes = self
                .total_output_bytes
                .saturating_sub(output_size(&removed.output));
            self.total_output_lines = self.total_output_lines.saturating_sub(removed.output.len());
        }
    }

    #[must_use]
    pub fn completed(&self) -> &[CommandBlock] {
        &self.completed
    }

    #[must_use]
    pub fn revision(&self) -> u64 {
        self.revision
    }
}

fn bounded_command(mut command: String) -> String {
    const MARKER: &str = "…";
    if command.len() <= MAX_COMMAND_BYTES {
        return command;
    }
    let mut end = MAX_COMMAND_BYTES - MARKER.len();
    while !command.is_char_boundary(end) {
        end -= 1;
    }
    command.truncate(end);
    command.push_str(MARKER);
    command
}

fn output_size(output: &[String]) -> usize {
    output.iter().map(String::len).sum::<usize>() + output.len().saturating_sub(1)
}

fn bounded_output(mut output: Vec<String>) -> Vec<String> {
    if output.len() > MAX_BLOCK_OUTPUT_LINES {
        let keep_from = output.len() - (MAX_BLOCK_OUTPUT_LINES - 1);
        let mut kept = Vec::with_capacity(MAX_BLOCK_OUTPUT_LINES);
        kept.push(TRUNCATION_LINE.to_owned());
        kept.extend(output.drain(keep_from..));
        output = kept;
    }

    let size = output_size(&output);
    if size <= MAX_BLOCK_OUTPUT_BYTES {
        return output;
    }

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
    kept
}
