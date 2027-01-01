"""Fixed RUN_COMMAND helper. Its only child is the Termux login shell."""
import fcntl
import hmac
import os
import pty
import select
import signal
import socket
import struct
import sys
import termios
import time

CHUNK = 16 * 1024
IUTF8 = 0x4000  # Linux value. Older Python versions have no constant.


def receive(stream, length):
    data = bytearray()
    while len(data) < length:
        chunk = stream.recv(length - len(data))
        if not chunk:
            raise EOFError
        data.extend(chunk)
    return bytes(data)


def authenticate(stream):
    port, key, uid = sys.stdin.buffer.readline(128).split()
    if int(uid) != os.getuid() or len(key) != 64:
        raise ValueError
    secret = bytes.fromhex(key.decode("ascii"))
    stream.settimeout(10)
    stream.connect(("127.0.0.1", int(port)))
    challenge = receive(stream, 32)
    nonce = os.urandom(32)
    stream.sendall(nonce + hmac.digest(secret, b"termux-pty-v1" + challenge + nonce, "sha256"))
    expected = hmac.digest(secret, b"shitty-pty-v1" + challenge + nonce, "sha256")
    if not hmac.compare_digest(receive(stream, 32), expected):
        raise ValueError
    return window(stream)


def window(stream):
    size = struct.unpack("!4H", receive(stream, 8))
    if not size[0] or not size[1]:
        raise ValueError
    return struct.pack("4H", *size)


def pump(stream, master, pid):
    os.set_blocking(master, False)
    # Android can pause the app. Wait for it instead of ending the shell. A
    # closed socket still interrupts blocked reads and writes.
    stream.settimeout(None)
    stream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    stream.sendall(b"\x01")
    pending = b""
    poll = select.poll()
    # Android is Linux. Keep observing a closed app socket even while the
    # foreground job has stopped reading. Buffer at most one frame each way.
    hangup = getattr(select, "POLLRDHUP", 0x2000)
    checked = time.monotonic()
    while True:
        poll.register(stream, hangup | (0 if pending else select.POLLIN))
        poll.register(master, select.POLLIN | (select.POLLOUT if pending else 0))
        ready = dict(poll.poll(1000))
        if not ready or time.monotonic() - checked >= 1:
            # A background job may hold the slave open after shell exit, and
            # may keep printing.
            checked = time.monotonic()
            child, status = os.waitpid(pid, os.WNOHANG)
            if child:
                return status
        network = ready.get(stream.fileno(), 0)
        terminal = ready.get(master, 0)
        if network & (hangup | select.POLLHUP | select.POLLERR | select.POLLNVAL):
            raise EOFError
        if network & select.POLLIN:
            length, = struct.unpack("!H", receive(stream, 2))
            if length > CHUNK:
                raise ValueError
            if length:
                pending = receive(stream, length)
            else:
                fcntl.ioctl(master, termios.TIOCSWINSZ, window(stream))
        if terminal & (select.POLLIN | select.POLLHUP | select.POLLERR):
            try:
                output = os.read(master, CHUNK)
            except BlockingIOError:
                continue
            except OSError:
                return
            if not output:
                return
            stream.sendall(struct.pack("!H", len(output)) + output)
        if terminal & select.POLLOUT and pending:
            try:
                pending = pending[os.write(master, pending):]
            except BlockingIOError:
                pass


def reap(pid, master):
    try:
        foreground = os.tcgetpgrp(master)
    except OSError:
        foreground = 0
    os.close(master)
    deadline = time.monotonic() + 0.5
    while time.monotonic() < deadline:
        child, status = os.waitpid(pid, os.WNOHANG)
        if child:
            return status
        time.sleep(0.01)
    # This session leader is our unreaped child. Never signal unrelated jobs.
    # A pipeline can outlive its group leader. No new process can take the
    # group's ID while it has members, so a missing leader is still ours.
    for group in (foreground, pid):
        try:
            owner = os.getsid(group) if group > 1 else 0
        except ProcessLookupError:
            owner = pid
        try:
            if owner == pid:
                os.killpg(group, signal.SIGKILL)
        except ProcessLookupError:
            pass
    return os.waitpid(pid, 0)[1]


def run(stream):
    initial = authenticate(stream)
    login = os.path.join(os.environ["PREFIX"], "bin", "login")
    if not os.access(login, os.X_OK):
        raise ValueError
    # No PTY or subprocess exists until both ends prove the same launch.
    # This close-on-exec pipe keeps the initial window setup ahead of any
    # resize from the app and distinguishes an exec failure from shell exit.
    reader, writer = os.pipe()
    pid, master = pty.fork()
    if pid == 0:
        try:
            os.close(reader)
            stream.close()
            fcntl.ioctl(0, termios.TIOCSWINSZ, initial)
            # Erase whole UTF-8 characters, like Termux's own terminal.
            modes = termios.tcgetattr(0)
            modes[0] |= IUTF8
            termios.tcsetattr(0, termios.TCSANOW, modes)
            # Python ignores these. Programs in the shell expect the defaults.
            signal.signal(signal.SIGPIPE, signal.SIG_DFL)
            signal.signal(signal.SIGXFSZ, signal.SIG_DFL)
            os.environ.update(TERM="xterm-256color", COLORTERM="truecolor")
            os.execv(login, [login])
        except BaseException:
            os.write(writer, b"!")
            os._exit(127)
    os.close(writer)
    status = None
    try:
        try:
            if not select.select([reader], [], [], 5)[0] or os.read(reader, 1):
                raise ValueError
        finally:
            os.close(reader)
        status = pump(stream, master, pid)
    except (EOFError, BrokenPipeError, ConnectionResetError):
        # End shell closes the authenticated app socket.
        return
    finally:
        if status is None:
            status = reap(pid, master)
        else:
            os.close(master)
    code = os.waitstatus_to_exitcode(status)
    stream.sendall(struct.pack("!HI", 0, code if code >= 0 else 128 - code))


try:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as connection:
        run(connection)
except Exception:
    # Never hand a traceback, launch data or terminal text to Termux logs.
    sys.exit(1)
