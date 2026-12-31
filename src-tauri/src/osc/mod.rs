//! Observation of terminal operating-system-control sequences.
//!
//! This observer leaves the input intact. Graphics admission happens separately
//! at Ghostty's APC boundaries. We report only OSC 133 boundaries and bounded editor
//! metadata that Ghostty does not expose as callbacks.

pub mod observer;

pub use observer::{ObservedEvent, OscObserver, SemanticEvent};
