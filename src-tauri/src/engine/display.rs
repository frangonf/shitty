//! Presentation state belongs to the view and survives terminal resets.

use libghostty_vt::{Error, Terminal, color::Rgb, report::ColorScheme};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TerminalTheme {
    Dark,
    Light,
    Eink,
}

impl TerminalTheme {
    pub(super) fn scheme(self) -> ColorScheme {
        match self {
            Self::Dark => ColorScheme::Dark,
            Self::Light | Self::Eink => ColorScheme::Light,
        }
    }

    pub(super) fn apply(self, terminal: &mut Terminal<'_, '_>) -> Result<(), Error> {
        // Keep the existing dark grid defaults and the light/E-ink defaults
        // from vtStyles.ts. Ghostty maintains any OSC overrides above these.
        let rgb = |r, g, b| Rgb { r, g, b };
        let white = rgb(255, 255, 255);
        let (fg, bg) = match self {
            Self::Dark => (white, rgb(0, 0, 0)),
            Self::Light => (rgb(31, 35, 40), white),
            Self::Eink => (rgb(17, 17, 17), white),
        };
        terminal
            .set_default_fg_color(Some(fg))?
            .set_default_bg_color(Some(bg))?;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
pub struct TerminalDisplay {
    pub theme: TerminalTheme,
    pub visible: bool,
}

impl Default for TerminalDisplay {
    fn default() -> Self {
        Self {
            theme: TerminalTheme::Dark,
            visible: true,
        }
    }
}

impl TerminalDisplay {
    pub(super) const VISIBLE: &'static [u8] = b"\x1b[?999;1n";

    pub(super) fn visibility(self) -> &'static [u8] {
        if self.visible {
            Self::VISIBLE
        } else {
            b"\x1b[?999;2n"
        }
    }
}
