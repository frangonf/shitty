//! Experimental OSC interception retained for the future semantic block layer.
//!
//! M1 feeds SSH output directly to Ghostty so two parsers cannot disagree on
//! stream boundaries or escape semantics. This chunk-safe filter remains
//! independently tested research code for a later shell protocol; it is not
//! part of the live terminal data path.

pub mod filter;

pub use filter::{OscEvent, OscFilter};
