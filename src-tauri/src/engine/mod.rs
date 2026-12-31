//! Terminal emulation and rendering boundary.
//!
//! Each session owns a Ghostty terminal on one dedicated actor thread because
//! Ghostty handles are deliberately `!Send + !Sync`. Async SSH and Tauri IPC
//! communicate with that actor through bounded messages. The versioned binary
//! snapshot module is the only rendering contract exposed to the frontend.

pub mod actor;
pub mod display;
pub mod ghostty;
mod graphics;
pub mod snapshot;
