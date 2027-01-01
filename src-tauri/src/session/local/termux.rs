//! One explicit Termux RUN_COMMAND invocation owns one interactive PTY.
//! The helper connects back once. Neither side offers a shell service.
use std::fmt::Write as _;
use std::io;
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, mpsc};
use tokio::task::JoinSet;
use tokio::time::timeout;
use zeroize::Zeroizing;

use super::{
    Driver, Grid, Pty, SessionError, SessionEvent, SessionIo, TerminalEvent, cancellation, relay,
};

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
pub(crate) use android::{driver, init};
#[cfg(all(test, target_os = "linux"))]
mod tests;

const HELPER: &str = include_str!("termux.py");
const START_TIMEOUT: Duration = Duration::from_secs(15);
const CANDIDATE_TIMEOUT: Duration = Duration::from_secs(1);
/// Peers checked at the same time. Others wait in the listener's queue.
const MAX_CANDIDATES: usize = 32;
const MAX_CHUNK: usize = 16 * 1024;
const START_ERROR: &str = "Termux did not start. Open Termux, install Python, enable allow-external-apps and reload Termux settings.";

struct Termux<L> {
    grid: Grid,
    launch: L,
}

impl<L, F> Driver for Termux<L>
where
    L: FnOnce(Zeroizing<String>) -> F + Send + 'static,
    F: Future<Output = Result<(), SessionError>> + Send,
{
    async fn run(self, io: &mut SessionIo) -> Result<(), SessionError> {
        let stream = tokio::select! {
            biased;
            _ = cancellation(&mut io.cancel) => return Ok(()),
            _ = io.events.closed() => return Ok(()),
            result = timeout(START_TIMEOUT, connect(self.grid, self.launch)) => {
                result.map_err(|_| SessionError::new(START_ERROR))??
            }
        };
        let (reader, writer) = stream.into_split();
        let pty = Bridge {
            reader: Mutex::new(reader),
            writer: Mutex::new(writer),
            events: io.events.clone(),
        };
        relay(io, &pty).await
    }
}

fn size(rows: u16, cols: u16, width: u32, height: u32) -> [u8; 8] {
    let width = u16::try_from(width).unwrap_or(u16::MAX);
    let height = u16::try_from(height).unwrap_or(u16::MAX);
    let mut bytes = [0; 8];
    let (pairs, _) = bytes.as_chunks_mut::<2>();
    pairs.copy_from_slice(&[rows, cols, width, height].map(u16::to_be_bytes));
    bytes
}

async fn connect<F>(
    grid: Grid,
    launch: impl FnOnce(Zeroizing<String>) -> F,
) -> Result<TcpStream, SessionError>
where
    F: Future<Output = Result<(), SessionError>>,
{
    let failure = |_| SessionError::new(START_ERROR);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(failure)?;
    let port = listener.local_addr().map_err(failure)?.port();
    let mut secret = Zeroizing::new([0; 32]);
    getrandom::fill(&mut *secret).map_err(|_| SessionError::new(START_ERROR))?;
    let mut config = Zeroizing::new(String::with_capacity(80));
    write!(config, "{port} ").unwrap();
    for byte in secret.iter() {
        write!(config, "{byte:02x}").unwrap();
    }
    launch(config).await?;

    // Any local app can reach this port. Check peers side by side, so silent or
    // failing ones cannot use up the launch. The caller bounds the total time.
    let secret = Arc::new(secret);
    let mut candidates = JoinSet::new();
    let (mut stream, reply) = loop {
        tokio::select! {
            accepted = listener.accept(), if candidates.len() < MAX_CANDIDATES => {
                let (mut stream, peer) = accepted.map_err(failure)?;
                if peer.ip() != Ipv4Addr::LOCALHOST || stream.set_nodelay(true).is_err() {
                    continue;
                }
                let secret = secret.clone();
                candidates.spawn(async move {
                    let reply = timeout(CANDIDATE_TIMEOUT, authenticate(&mut stream, &secret))
                        .await
                        .ok()?
                        .ok()?;
                    Some((stream, reply))
                });
            }
            Some(checked) = candidates.join_next() => {
                if let Ok(Some(helper)) = checked {
                    break helper;
                }
            }
        }
    };
    // Close before authorizing the helper to fork. A stale launch cannot
    // authenticate a replacement listener, even if Android reuses a port.
    drop(listener);
    candidates.shutdown().await;
    drop(secret);
    stream.write_all(&reply).await.map_err(failure)?;
    stream
        .write_all(&size(
            grid.rows,
            grid.cols,
            u32::from(grid.cols) * grid.cell_width,
            u32::from(grid.rows) * grid.cell_height,
        ))
        .await
        .map_err(failure)?;
    if stream.read_u8().await.map_err(failure)? != 1 {
        return Err(SessionError::new(START_ERROR));
    }
    Ok(stream)
}

fn proof(secret: &[u8; 32], role: &[u8], challenge: &[u8; 32], nonce: &[u8; 32]) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("fixed HMAC key size");
    mac.update(role);
    mac.update(challenge);
    mac.update(nonce);
    mac
}

async fn authenticate(stream: &mut TcpStream, secret: &[u8; 32]) -> io::Result<[u8; 32]> {
    let mut challenge = [0; 32];
    getrandom::fill(&mut challenge).map_err(|_| io::ErrorKind::Other)?;
    stream.write_all(&challenge).await?;
    let mut nonce = [0; 32];
    let mut reply = [0; 32];
    stream.read_exact(&mut nonce).await?;
    stream.read_exact(&mut reply).await?;
    proof(secret, b"termux-pty-v1", &challenge, &nonce)
        .verify_slice(&reply)
        .map_err(|_| io::ErrorKind::PermissionDenied)?;
    Ok(proof(secret, b"shitty-pty-v1", &challenge, &nonce)
        .finalize()
        .into_bytes()
        .into())
}

// A frame carries a big-endian length and that many opaque terminal bytes.
// Zero marks a window change toward the helper or an exit status from it.
struct Bridge {
    reader: Mutex<OwnedReadHalf>,
    writer: Mutex<OwnedWriteHalf>,
    events: mpsc::Sender<SessionEvent>,
}

impl Pty for Bridge {
    async fn read(&self) -> io::Result<Option<Bytes>> {
        let mut reader = self.reader.lock().await;
        let length = usize::from(reader.read_u16().await?);
        if length == 0 {
            let status = reader.read_u32().await?;
            self.events
                .send(SessionEvent::ExitStatus { status })
                .await
                .map_err(|_| io::ErrorKind::BrokenPipe)?;
            return Ok(None);
        }
        if length > MAX_CHUNK {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut bytes = vec![0; length];
        reader.read_exact(&mut bytes).await?;
        Ok(Some(bytes.into()))
    }

    async fn write(&self, event: TerminalEvent) -> io::Result<()> {
        let mut writer = self.writer.lock().await;
        match event {
            TerminalEvent::TransportWrite(bytes) => {
                for chunk in bytes.chunks(MAX_CHUNK) {
                    writer.write_u16(chunk.len() as u16).await?;
                    writer.write_all(chunk).await?;
                }
            }
            TerminalEvent::WindowChange {
                rows,
                cols,
                pixel_width,
                pixel_height,
            } => {
                writer.write_u16(0).await?;
                writer
                    .write_all(&size(rows, cols, pixel_width, pixel_height))
                    .await?;
            }
            _ => unreachable!("only writes and resize requests reach a PTY"),
        }
        Ok(())
    }
}
