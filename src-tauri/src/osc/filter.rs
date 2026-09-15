//! Chunk-safe OSC pre-filter.
//!
//! State machine over the host byte stream:
//!
//! ```text
//! Ground --ESC--> Esc --']'--> Osc --BEL/ST--> dispatch
//!                    |            |
//!                    |            +--ESC--> OscEsc --'\\'--> dispatch (ST)
//!                    |                        |
//!                    |                        +--other--> abort (flush + rehandle)
//!                    +--other--> passthrough (ESC + byte)
//! ```
//!
//! Fidelity notes, because subtle filter bugs corrupt terminals:
//!
//! * Only an `ESC ]` adjacency starts an OSC. An `]` inside CSI
//!   parameters cannot false-trigger because it is consumed as the CSI
//!   final byte before another ESC can precede it.
//! * An `ESC` inside an OSC string aborts it and starts a new escape
//!   sequence — matching the Williams DEC parser state machine that vte,
//!   alacritty_terminal and ghostty all implement. On abort we flush the
//!   partial payload as passthrough (the engine drops the unterminated
//!   OSC) and then re-handle the ESC, so the follow-up sequence survives.
//! * Oversized OSCs (over [`MAX_OSC_BYTES`]) are flushed as passthrough
//!   and the filter returns to `Ground`. A stray terminator byte may then
//!   reach the engine as a BEL — harmless, and far better than buffering
//!   unbounded data. Our claimed sequences are tiny; anything huge is not
//!   ours.
//!
//! Chunk safety: OSC sequences routinely straddle SSH read boundaries, so
//! [`OscFilter::push`] buffers partial payloads and makes no assumptions
//! about input granularity.

/// Largest OSC payload we will buffer before declaring it not-ours.
pub const MAX_OSC_BYTES: usize = 8192;

/// A semantic event extracted from the stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OscEvent {
    /// `OSC 133;A` — prompt start (FinalTerm shell integration).
    PromptStart,
    /// `OSC 133;B` — command input start.
    PromptInput,
    /// `OSC 133;C` — command execution start (preexec).
    CommandStart,
    /// `OSC 133;D[;exit]` — command finished (precmd), with exit code when
    /// the shell reports one.
    CommandFinished(Option<u32>),
    /// `OSC 7;file://host/path` — working directory report.
    Cwd(String),
    /// `OSC 52;selection;base64` — clipboard set/read request; payload is
    /// passed through undecoded, consumers own the base64 and size policy.
    Clipboard(String),
    /// `OSC 777;notify;title;body` — desktop notification.
    Notify { title: String, body: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum State {
    /// Start state: normal data passes through untouched.
    #[default]
    Ground,
    Esc,
    Osc,
    /// Saw ESC while collecting an OSC; `\\` completes ST, anything else
    /// aborts.
    OscEsc,
}

#[derive(Debug, Default)]
pub struct OscFilter {
    state: State,
    buf: Vec<u8>,
}

impl OscFilter {
    pub fn new() -> Self {
        Self {
            state: State::Ground,
            buf: Vec::new(),
        }
    }

    /// Feed `input`; everything the filter does not claim is appended to
    /// `passthrough` (forward these to the VT engine), and claimed
    /// semantic sequences are appended to `events`.
    pub fn push(&mut self, input: &[u8], passthrough: &mut Vec<u8>, events: &mut Vec<OscEvent>) {
        for &byte in input {
            match self.state {
                State::Ground => {
                    if byte == 0x1b {
                        self.state = State::Esc;
                    } else {
                        passthrough.push(byte);
                    }
                }
                State::Esc => {
                    if byte == b']' {
                        self.buf.clear();
                        self.state = State::Osc;
                    } else {
                        // Any other escape (CSI, DCS, SS3, a lone ESC) is
                        // the engine's business, not ours.
                        passthrough.push(0x1b);
                        passthrough.push(byte);
                        self.state = State::Ground;
                    }
                }
                State::Osc => match byte {
                    0x07 => {
                        self.dispatch(passthrough, events, true);
                        self.state = State::Ground;
                    }
                    0x1b => self.state = State::OscEsc,
                    _ => {
                        if self.buf.len() >= MAX_OSC_BYTES {
                            // Not ours: flush what we have and let the
                            // remainder flow through raw.
                            self.flush_partial(passthrough);
                            self.state = State::Ground;
                            // `byte` itself is ordinary payload; drop the
                            // ESC framing but keep the byte so the engine
                            // stays byte-count compatible for anything
                            // length-sensitive.
                            passthrough.push(byte);
                        } else {
                            self.buf.push(byte);
                        }
                    }
                },
                State::OscEsc => {
                    if byte == b'\\' {
                        self.dispatch(passthrough, events, false);
                        self.state = State::Ground;
                    } else {
                        // ESC aborted the string: emit the partial OSC so
                        // the engine discards it the same way a real
                        // parser would, then re-handle this byte as the
                        // start of the next escape sequence.
                        self.flush_partial(passthrough);
                        self.state = State::Esc;
                        // Re-process `byte` in Esc state without
                        // consuming another input byte.
                        self.step_esc(byte, passthrough);
                    }
                }
            }
        }
    }

    fn step_esc(&mut self, byte: u8, passthrough: &mut Vec<u8>) {
        if byte == b']' {
            self.buf.clear();
            self.state = State::Osc;
        } else {
            passthrough.push(0x1b);
            passthrough.push(byte);
            self.state = State::Ground;
        }
    }

    /// Emit the buffered partial OSC as passthrough with a BEL
    /// terminator. Used for aborted and oversized strings.
    fn flush_partial(&mut self, passthrough: &mut Vec<u8>) {
        passthrough.push(0x1b);
        passthrough.push(b']');
        passthrough.extend_from_slice(&self.buf);
        passthrough.push(0x07);
        self.buf.clear();
    }

    /// A complete OSC string is in `buf`. Either turn it into an event or
    /// re-emit it byte-exact for the engine.
    fn dispatch(&mut self, passthrough: &mut Vec<u8>, events: &mut Vec<OscEvent>, bel: bool) {
        let payload = std::mem::take(&mut self.buf);
        match parse_event(&payload) {
            Some(event) => events.push(event),
            None => {
                passthrough.push(0x1b);
                passthrough.push(b']');
                passthrough.extend_from_slice(&payload);
                if bel {
                    passthrough.push(0x07);
                } else {
                    passthrough.extend_from_slice(&[0x1b, b'\\']);
                }
            }
        }
    }
}

/// Parse a complete OSC payload (without `ESC ]` framing or terminator).
fn parse_event(payload: &[u8]) -> Option<OscEvent> {
    let text = std::str::from_utf8(payload).ok()?;
    let (code, rest) = match text.split_once(';') {
        Some((code, rest)) => (code, rest),
        None => return None,
    };
    match code {
        "133" => match rest {
            "A" => Some(OscEvent::PromptStart),
            "B" => Some(OscEvent::PromptInput),
            "C" => Some(OscEvent::CommandStart),
            _ => {
                // "D" or "D;exit"; tolerate shells that append extra fields.
                let mut parts = rest.splitn(2, ';');
                if parts.next() != Some("D") {
                    return None;
                }
                let exit = parts.next().and_then(|e| e.parse::<u32>().ok());
                Some(OscEvent::CommandFinished(exit))
            }
        },
        // OSC 7 reports "file://host/path"; keep the whole string and let
        // the blocks layer own URL parsing (chuchu's decodeOsc7FilePath
        // has the edge cases).
        "7" => Some(OscEvent::Cwd(rest.to_owned())),
        // OSC 52 form is "selection;base64"; we claim any selection.
        "52" => {
            let (_selection, data) = rest.split_once(';')?;
            Some(OscEvent::Clipboard(data.to_owned()))
        }
        "777" => {
            // "notify;title;body" with ';' legal inside body.
            let mut parts = rest.splitn(3, ';');
            if parts.next() != Some("notify") {
                return None;
            }
            let title = parts.next()?;
            let body = parts.next()?;
            Some(OscEvent::Notify {
                title: title.to_owned(),
                body: body.to_owned(),
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(input: &[&[u8]]) -> (Vec<u8>, Vec<OscEvent>) {
        let mut filter = OscFilter::new();
        let mut passthrough = Vec::new();
        let mut events = Vec::new();
        for chunk in input {
            filter.push(chunk, &mut passthrough, &mut events);
        }
        (passthrough, events)
    }

    #[test]
    fn plain_text_flows_through() {
        let (out, events) = run(&[b"hello world\r\n"]);
        assert_eq!(out, b"hello world\r\n");
        assert!(events.is_empty());
    }

    #[test]
    fn extracts_133_prompt_start_with_bel() {
        let (out, events) = run(&[b"\x1b]133;A\x07$ "]);
        assert_eq!(out, b"$ ");
        assert_eq!(events, vec![OscEvent::PromptStart]);
    }

    #[test]
    fn extracts_133_command_finished_with_st() {
        let (out, events) = run(&[b"\x1b]133;D;0\x1b\\"]);
        assert!(out.is_empty());
        assert_eq!(events, vec![OscEvent::CommandFinished(Some(0))]);
    }

    #[test]
    fn extracts_133_command_finished_without_exit_code() {
        let (_, events) = run(&[b"\x1b]133;D\x07"]);
        assert_eq!(events, vec![OscEvent::CommandFinished(None)]);
    }

    #[test]
    fn extracts_cwd_and_notify() {
        let (_, events) = run(&[b"\x1b]7;file://srv/home/fran\x07"]);
        assert_eq!(
            events,
            vec![OscEvent::Cwd("file://srv/home/fran".to_owned())]
        );
        let (_, events) = run(&[b"\x1b]777;notify;deploy;done; took 5s\x07"]);
        assert_eq!(
            events,
            vec![OscEvent::Notify {
                title: "deploy".to_owned(),
                body: "done; took 5s".to_owned()
            }]
        );
    }

    #[test]
    fn extracts_clipboard() {
        let (_, events) = run(&[b"\x1b]52;c;aGVsbG8=\x07"]);
        assert_eq!(events, vec![OscEvent::Clipboard("aGVsbG8=".to_owned())]);
    }

    #[test]
    fn unknown_osc_passes_through_byte_exact() {
        let input = b"\x1b]0;my title\x07after";
        let (out, events) = run(&[input]);
        assert_eq!(out, input);
        assert!(events.is_empty());
    }

    #[test]
    fn sequences_split_across_chunks() {
        let (out, events) = run(&[b"\x1b]13", b"3;A\x07", b"$ "]);
        assert_eq!(out, b"$ ");
        assert_eq!(events, vec![OscEvent::PromptStart]);
    }

    #[test]
    fn st_form_split_across_chunks() {
        let (out, events) = run(&[b"\x1b]133", b";C\x1b", b"\\ok"]);
        assert_eq!(out, b"ok");
        assert_eq!(events, vec![OscEvent::CommandStart]);
    }

    #[test]
    fn esc_aborts_osc_and_keeps_next_sequence() {
        // Aborted 133 followed immediately by a CSI the engine must see.
        let (out, events) = run(&[b"\x1b]133;A\x1b[A"]);
        assert!(events.is_empty());
        // Partial OSC is flushed (engine drops it) and CSI A survives.
        assert_eq!(out, b"\x1b]133;A\x07\x1b[A");
    }

    #[test]
    fn oversized_osc_is_not_ours() {
        let mut giant = Vec::new();
        giant.extend_from_slice(b"\x1b]0;");
        giant.extend(std::iter::repeat_n(b'x', MAX_OSC_BYTES + 100));
        giant.push(0x07);
        // The filter should neither panic nor lose the following event.
        let mut tail = giant.clone();
        tail.extend_from_slice(b"\x1b]133;A\x07");
        let (_, events) = run(&[&tail]);
        assert_eq!(events, vec![OscEvent::PromptStart]);
    }

    #[test]
    fn filter_survives_lone_escapes() {
        let (out, events) = run(&[b"\x1b", b"[2J", b"\x1bOP"]);
        assert_eq!(out, b"\x1b[2J\x1bOP");
        assert!(events.is_empty());
    }
}
