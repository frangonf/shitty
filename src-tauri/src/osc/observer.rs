//! Byte-transparent observation of the small OSC 133 subset used for blocks.
//!
//! The observer never returns a replacement byte stream. Callers continue to
//! feed every original byte to Ghostty and use the reported end offsets only to
//! apply semantic events after Ghostty has consumed their terminating byte.

pub const MAX_OSC_BYTES: usize = 8192;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SemanticEvent {
    PromptStart,
    ContinuationStart,
    PromptInput,
    InputLineCount { count: usize },
    CommandStart,
    CommandFinished { exit_status: Option<i32> },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObservedEvent {
    /// Exclusive offset in the current input chunk where this OSC ended.
    pub end: usize,
    pub event: SemanticEvent,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
enum State {
    #[default]
    Ground,
    Esc,
    Osc,
    OscEsc,
}

#[derive(Debug, Default)]
pub struct OscObserver {
    state: State,
    payload: Vec<u8>,
    overflowed: bool,
}

impl OscObserver {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn observe(&mut self, input: &[u8]) -> Vec<ObservedEvent> {
        let mut events = Vec::new();
        for (index, &byte) in input.iter().enumerate() {
            match self.state {
                State::Ground => match byte {
                    0x1b => self.state = State::Esc,
                    0x9d => self.start_osc(),
                    _ => {}
                },
                State::Esc => {
                    if byte == b']' {
                        self.start_osc();
                    } else if byte != 0x1b {
                        self.state = State::Ground;
                    }
                }
                State::Osc => match byte {
                    0x07 | 0x9c => self.finish(index + 1, &mut events),
                    0x1b => self.state = State::OscEsc,
                    _ => self.push_payload(byte),
                },
                State::OscEsc => {
                    if byte == b'\\' {
                        self.finish(index + 1, &mut events);
                    } else if byte == b']' {
                        self.start_osc();
                    } else {
                        self.payload.clear();
                        self.overflowed = false;
                        self.state = if byte == 0x1b {
                            State::Esc
                        } else {
                            State::Ground
                        };
                    }
                }
            }
        }
        events
    }

    fn start_osc(&mut self) {
        self.payload.clear();
        self.overflowed = false;
        self.state = State::Osc;
    }

    fn push_payload(&mut self, byte: u8) {
        if self.payload.len() < MAX_OSC_BYTES {
            self.payload.push(byte);
        } else {
            self.overflowed = true;
        }
    }

    fn finish(&mut self, end: usize, events: &mut Vec<ObservedEvent>) {
        if !self.overflowed
            && let Some(event) = parse_semantic_event(&self.payload)
        {
            events.push(ObservedEvent { end, event });
        }
        self.payload.clear();
        self.overflowed = false;
        self.state = State::Ground;
    }
}

fn parse_semantic_event(payload: &[u8]) -> Option<SemanticEvent> {
    let text = std::str::from_utf8(payload).ok()?;
    let mut fields = text.split(';');
    if fields.next()? != "133" {
        return None;
    }
    match fields.next()? {
        "A" => Some(SemanticEvent::PromptStart),
        "P" => Some(SemanticEvent::ContinuationStart),
        "B" => Some(SemanticEvent::PromptInput),
        "S" => fields.find_map(|field| {
            field
                .strip_prefix("lines=")
                .and_then(|count| count.parse().ok())
                .map(|count| SemanticEvent::InputLineCount { count })
        }),
        "C" => Some(SemanticEvent::CommandStart),
        "D" => Some(SemanticEvent::CommandFinished {
            exit_status: fields.next().and_then(|value| value.parse().ok()),
        }),
        _ => None,
    }
}
