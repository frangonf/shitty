// The only entry points to the app-scoped peer are the native Rust bindings.
// Each relay owns one descriptor and one fixed destination inside the netstack.
package main

// #include <stdint.h>
import "C"

import (
	"context"
	"io"
	"net"
	"net/netip"
	"net/url"
	"os"
	"runtime/cgo"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/netbirdio/netbird/client/embed"
)

func main() {}

type peer interface {
	IdentityForIP(netip.Addr) (string, string, bool)
	Dial(context.Context, string, string) (net.Conn, error)
}

type network struct {
	peer
	ctx          context.Context
	cancel       context.CancelFunc
	stop         func(context.Context) error
	generation   uint64
	syncDeadline time.Time
}

var state struct {
	sync.Mutex
	busy    bool
	next    uint64
	current *network
}

func validManagement(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return false
	}
	if u.Port() != "" {
		port, err := strconv.ParseUint(u.Port(), 10, 16)
		return err == nil && port > 0
	}
	return true
}

//export shitty_netbird_current
func shitty_netbird_current() C.uint64_t {
	state.Lock()
	defer state.Unlock()
	if state.current == nil {
		return 0
	}
	return C.uint64_t(state.current.generation)
}

//export shitty_netbird_join
func shitty_netbird_join(server, key *C.char) C.int {
	return start(embed.Options{ManagementURL: C.GoString(server), SetupKey: C.GoString(key)})
}

func start(opts embed.Options) C.int {
	if !validManagement(opts.ManagementURL) {
		return 1
	}
	state.Lock()
	if state.busy || state.current != nil {
		state.Unlock()
		return 2
	}
	state.busy = true
	state.Unlock()

	// The SDK's initial management login can outlast the Start context.
	// Keep ownership until it unwinds, even after the caller times out.
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	result := make(chan *embed.Client)
	opts.DeviceName = "shitty-android"
	opts.LogOutput = io.Discard
	opts.BlockInbound = true
	opts.BlockLANAccess = true
	opts.DisableClientRoutes = true
	opts.DisableIPv6 = true
	go func() {
		client, err := embed.New(opts)
		if err == nil {
			err = client.Start(ctx)
		}
		if err != nil {
			client = nil
		}
		select {
		case result <- client:
		case <-ctx.Done():
			if client != nil {
				stop(client.Stop)
			}
			idle()
		}
	}()
	select {
	case client := <-result:
		state.Lock()
		defer state.Unlock()
		state.busy = false
		if client == nil {
			return 3
		}
		state.next++
		lifetime, disconnect := context.WithCancel(context.Background())
		state.current = &network{
			peer: client, ctx: lifetime, cancel: disconnect, stop: client.Stop,
			generation: state.next, syncDeadline: time.Now().Add(5 * time.Second),
		}
		return 0
	case <-ctx.Done():
		return 4
	}
}

func idle() {
	state.Lock()
	state.busy = false
	state.Unlock()
}

func stop(fn func(context.Context) error) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return fn(ctx) == nil
}

//export shitty_netbird_leave
func shitty_netbird_leave() C.int {
	state.Lock()
	n := state.current
	if n == nil {
		state.Unlock()
		return 1
	}
	state.current, state.busy = nil, true
	state.Unlock()
	defer idle()
	n.cancel()
	if !stop(n.stop) {
		return 1
	}
	return 0
}

type relay struct {
	local, remote net.Conn
	closed        atomic.Bool
}

func (r *relay) close() {
	if !r.closed.Swap(true) {
		r.local.Close()
		r.remote.Close()
	}
}

func (r *relay) forward(dst, src net.Conn, udp bool) {
	defer r.close()
	if !udp {
		_, _ = io.Copy(dst, src)
		return
	}
	// Preserve packet boundaries, including for adjacent Mosh fragments.
	buf := make([]byte, 65535)
	for {
		n, err := src.Read(buf)
		if err != nil {
			return
		}
		if n == 0 {
			continue
		}
		if written, err := dst.Write(buf[:n]); err != nil || written != n {
			return
		}
	}
}

// Start can return before the first network map. Only wait during that
// initial window. Never send a packet until the SDK recognizes the peer.
func (n *network) knows(ip netip.Addr) bool {
	for {
		if _, _, ok := n.IdentityForIP(ip); ok {
			return n.ctx.Err() == nil
		}
		if time.Now().After(n.syncDeadline) {
			return false
		}
		select {
		case <-n.ctx.Done():
			return false
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func attach(n *network, generation uint64, ip netip.Addr, port uint16, local net.Conn, udp bool) *relay {
	if n == nil || generation != n.generation || !ip.Is4() || port == 0 ||
		(udp && (port < 60000 || port > 61000)) {
		return nil
	}
	if !n.knows(ip) {
		return nil
	}
	protocol := "tcp"
	if udp {
		protocol = "udp"
	}
	ctx, cancel := context.WithTimeout(n.ctx, 12*time.Second)
	defer cancel()
	remote, err := n.Dial(ctx, protocol, netip.AddrPortFrom(ip, port).String())
	if err != nil {
		return nil
	}
	r := &relay{local: local, remote: remote}
	unregister := context.AfterFunc(n.ctx, r.close)
	go func() {
		defer unregister()
		r.forward(remote, local, udp)
	}()
	go r.forward(local, remote, udp)
	return r
}

//export shitty_netbird_dial
func shitty_netbird_dial(generation C.uint64_t, address C.uint32_t, port C.uint16_t, fd C.int, udp C.int) C.uintptr_t {
	// FileConn duplicates fd. Consume the Rust-owned descriptor on every path.
	f := os.NewFile(uintptr(fd), "shitty-netbird")
	if f == nil {
		return 0
	}
	local, err := net.FileConn(f)
	f.Close()
	if err != nil {
		return 0
	}
	state.Lock()
	n := state.current
	state.Unlock()
	ip := netip.AddrFrom4([4]byte{byte(address >> 24), byte(address >> 16), byte(address >> 8), byte(address)})
	r := attach(n, uint64(generation), ip, uint16(port), local, udp != 0)
	if r == nil {
		local.Close()
		return 0
	}
	if udp != 0 {
		return C.uintptr_t(cgo.NewHandle(r))
	}
	// TCP closes naturally when russh drops its end of the stream pair.
	return 1
}

//export shitty_netbird_udp_alive
func shitty_netbird_udp_alive(id C.uintptr_t) C.int {
	if cgo.Handle(id).Value().(*relay).closed.Load() {
		return 0
	}
	return 1
}

//export shitty_netbird_udp_close
func shitty_netbird_udp_close(id C.uintptr_t) {
	handle := cgo.Handle(id)
	handle.Value().(*relay).close()
	handle.Delete()
}
