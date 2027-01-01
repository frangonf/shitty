use std::ffi::OsString;
use std::io;
use std::os::fd::{AsRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::process::{ExitStatus, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use bytes::Bytes;
use nix::errno::Errno;
use nix::fcntl::{FcntlArg, FdFlag, OFlag, fcntl};
use nix::libc;
use nix::pty::{Winsize, openpty};
use nix::sys::signal::{Signal, killpg};
use nix::sys::termios::{InputFlags, SetArg, tcgetattr, tcsetattr};
use nix::unistd::{self, Pid, User};
use tokio::io::Interest;
use tokio::io::unix::AsyncFd;
use tokio::process::{Child, Command};

use super::{
    Driver, Grid, Pty, SessionError, SessionEvent, SessionIo, TerminalEvent, relay, send_event,
};

#[cfg(test)]
mod tests;

// openpty does not set close-on-exec atomically. Serialize allocation with
// spawning so concurrent terminals cannot inherit another terminal's FDs.
static SPAWN: Mutex<()> = Mutex::new(());

pub(crate) struct Desktop {
    grid: Grid,
    account: User,
}

struct Master(AsyncFd<OwnedFd>);

fn size(rows: u16, cols: u16, width: u32, height: u32) -> Winsize {
    Winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: u16::try_from(width).unwrap_or(u16::MAX),
        ws_ypixel: u16::try_from(height).unwrap_or(u16::MAX),
    }
}

/// Select the locale and display settings a login shell cannot derive itself.
fn inherited(macos: bool, get: impl Fn(&str) -> Option<OsString>) -> Vec<(&'static str, OsString)> {
    let mut selected: Vec<_> = [
        "LANG",
        "LC_CTYPE",
        "LC_ALL",
        "DISPLAY",
        "XAUTHORITY",
        "WAYLAND_DISPLAY",
        "XDG_RUNTIME_DIR",
    ]
    .into_iter()
    .filter_map(|key| Some((key, get(key)?)))
    .collect();
    // macOS starts apps from Finder without a locale. This terminal is UTF-8.
    if macos
        && !selected
            .iter()
            .any(|(key, _)| matches!(*key, "LANG" | "LC_CTYPE" | "LC_ALL"))
    {
        selected.push(("LC_CTYPE", "en_US.UTF-8".into()));
    }
    selected
}

impl Desktop {
    pub(crate) async fn new(grid: Grid) -> Result<Self, String> {
        let account = tokio::task::spawn_blocking(|| User::from_uid(unistd::getuid()))
            .await
            .ok()
            .and_then(Result::ok)
            .flatten()
            .ok_or("Could not look up the local account.")?;
        Ok(Self { grid, account })
    }

    fn open(self) -> io::Result<(Master, Child)> {
        let Self { grid, account } = self;
        if !account.shell.is_absolute() || !account.dir.is_absolute() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut command = Command::new(&account.shell);
        command.as_std_mut().arg0(format!(
            "-{}",
            account
                .shell
                .file_name()
                .ok_or(io::ErrorKind::InvalidInput)?
                .to_string_lossy()
        ));
        command
            .arg("-i")
            .current_dir(&account.dir)
            .env_clear()
            .env("USER", &account.name)
            .env("LOGNAME", &account.name)
            .env("HOME", &account.dir)
            .env("SHELL", &account.shell)
            .env("TERM", "xterm-256color")
            .env("COLORTERM", "truecolor")
            .env("PATH", "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
            .envs(inherited(cfg!(target_os = "macos"), |key| {
                std::env::var_os(key)
            }))
            .kill_on_drop(true);
        let initial = size(
            grid.rows,
            grid.cols,
            u32::from(grid.cols) * grid.cell_width,
            u32::from(grid.rows) * grid.cell_height,
        );
        let _spawn = SPAWN.lock().map_err(|_| io::ErrorKind::Other)?;
        let pair = openpty(Some(&initial), None)?;
        for fd in [&pair.master, &pair.slave] {
            fcntl(fd, FcntlArg::F_SETFD(FdFlag::FD_CLOEXEC))?;
        }
        // Let canonical line editing erase whole UTF-8 characters, as over SSH.
        let mut modes = tcgetattr(&pair.slave)?;
        modes.input_flags.insert(InputFlags::IUTF8);
        tcsetattr(&pair.slave, SetArg::TCSANOW, &modes)?;
        fcntl(&pair.master, FcntlArg::F_SETFL(OFlag::O_NONBLOCK))?;
        // SAFETY: the OwnedFd stays open and unchanged until AsyncFd drops it.
        let master = Master(unsafe { AsyncFd::register(pair.master)? });
        command
            .stdin(Stdio::from(pair.slave.try_clone()?))
            .stdout(Stdio::from(pair.slave.try_clone()?))
            .stderr(Stdio::from(pair.slave));
        // SAFETY: only session setup syscalls run after fork. The command
        // has already duplicated the slave onto standard input at this point.
        unsafe {
            command.pre_exec(|| {
                // The constant is narrower than the request argument on macOS.
                if libc::setsid() == -1 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        Ok((master, command.spawn()?))
    }
}

impl Pty for Master {
    async fn read(&self) -> io::Result<Option<Bytes>> {
        let mut buffer = vec![0; 16 * 1024];
        let result = self
            .0
            .async_io(Interest::READABLE, |fd| {
                unistd::read(fd, &mut buffer).map_err(io::Error::from)
            })
            .await;
        match result {
            Ok(0) => Ok(None),
            // Linux reports EIO once the last slave descriptor closes.
            Err(error) if error.raw_os_error() == Some(libc::EIO) => Ok(None),
            Ok(n) => {
                buffer.truncate(n);
                Ok(Some(Bytes::from(buffer)))
            }
            Err(error) => Err(error),
        }
    }

    async fn write(&self, event: TerminalEvent) -> io::Result<()> {
        match event {
            TerminalEvent::TransportWrite(bytes) => {
                let mut remaining = bytes.as_slice();
                while !remaining.is_empty() {
                    let written = self
                        .0
                        .async_io(Interest::WRITABLE, |fd| {
                            unistd::write(fd, remaining).map_err(io::Error::from)
                        })
                        .await?;
                    if written == 0 {
                        return Err(io::ErrorKind::WriteZero.into());
                    }
                    remaining = &remaining[written..];
                }
            }
            TerminalEvent::WindowChange {
                rows,
                cols,
                pixel_width,
                pixel_height,
            } => {
                let window = size(rows, cols, pixel_width, pixel_height);
                // SAFETY: the live PTY master and winsize outlive the ioctl.
                Errno::result(unsafe {
                    libc::ioctl(self.0.as_raw_fd(), libc::TIOCSWINSZ, &window)
                })?;
            }
            _ => unreachable!("only writes and resize requests reach a PTY"),
        }
        Ok(())
    }
}

impl Driver for Desktop {
    async fn run(self, io: &mut SessionIo) -> Result<(), SessionError> {
        if *io.cancel.borrow() {
            return Ok(());
        }
        let (master, mut child) = self
            .open()
            .map_err(|_| SessionError::new("Could not start the local login shell."))?;
        let status = tokio::select! {
            status = child.wait() => status,
            result = relay(io, &master) => {
                let status = close(master, &mut child).await;
                result?;
                status
            }
        };
        let status =
            status.map_err(|_| SessionError::new("Could not wait for the local shell."))?;
        if let Some(code) = status.code() {
            send_event(
                &io.events,
                SessionEvent::ExitStatus {
                    status: code as u32,
                },
            )
            .await?;
        }
        Ok(())
    }
}

async fn close(master: Master, child: &mut Child) -> io::Result<ExitStatus> {
    let foreground = unistd::tcgetpgrp(master.0.get_ref()).ok();
    drop(master); // Hang up the controlling terminal and wake foreground jobs.
    if let Ok(status) = tokio::time::timeout(Duration::from_millis(500), child.wait()).await {
        return status;
    }
    // The session leader is still our unreaped child. Never signal a
    // foreground group that no longer belongs to this PTY's session. In a
    // pipeline the group can outlive its leader. No new process can take a
    // group's ID while the group has members, so a missing leader is still ours.
    if let Some(pid) = child.id().map(|id| Pid::from_raw(id as i32)) {
        if let Some(group) = foreground
            && group.as_raw() > 1
            && [Ok(pid), Err(Errno::ESRCH)].contains(&unistd::getsid(Some(group)))
        {
            let _ = killpg(group, Signal::SIGKILL);
        }
        let _ = killpg(pid, Signal::SIGKILL);
    }
    child.start_kill()?;
    child.wait().await
}
