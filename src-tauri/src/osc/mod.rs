//! Observation of terminal operating-system-control sequences.
//!
//! The live semantic path is byte-transparent: every host byte still reaches
//! Ghostty. The observer reports only OSC 133 boundaries that require product
//! lifecycle metadata Ghostty does not expose as callbacks.

pub mod observer;

pub use observer::{ObservedEvent, OscObserver, SemanticEvent};
