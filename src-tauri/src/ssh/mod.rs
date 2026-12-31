//! SSH transport, host-key policy, and session lifecycle.
//!
//! `russh` owns the network connection on the async runtime. Terminal bytes
//! cross bounded channels to a dedicated Ghostty actor; remote bytes are never
//! intercepted or rewritten before emulation.

pub(crate) mod forwarding;
pub mod known_hosts;
pub mod manager;
pub mod session;
