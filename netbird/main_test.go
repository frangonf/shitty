package main

import (
	"context"
	"io"
	"net"
	"net/netip"
	"testing"
	"time"
)

func TestManagementOrigin(t *testing.T) {
	for _, raw := range []string{"https://api.netbird.io:443", "https://self.test/", "https://[::1]:8443"} {
		if !validManagement(raw) {
			t.Errorf("rejected %s", raw)
		}
	}
	for _, raw := range []string{"http://example.org", "https://", "https://user@example.org", "https://example.org/login", "https://example.org?x=y", "https://example.org#fragment", "https://example.org:65536"} {
		if validManagement(raw) {
			t.Errorf("accepted %s", raw)
		}
	}
}

type fixturePeer struct {
	calls  int
	server net.Conn
}

func (p *fixturePeer) IdentityForIP(ip netip.Addr) (string, string, bool) {
	return "", "", ip.String() == "100.99.0.2"
}

func (p *fixturePeer) Dial(_ context.Context, network, address string) (net.Conn, error) {
	p.calls++
	if network != "tcp" || address != "100.99.0.2:22" {
		panic("unexpected destination")
	}
	left, right := net.Pipe()
	p.server = right
	return left, nil
}

func TestRelayLifetimeAndGeneration(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &fixturePeer{}
	n := &network{peer: p, generation: 2, ctx: ctx}
	ip := netip.MustParseAddr("100.99.0.2")
	app, local := net.Pipe()
	defer app.Close()
	defer local.Close()
	if attach(n, 1, ip, 22, local, false) != nil || attach(n, 2, ip, 22, local, true) != nil ||
		attach(n, 2, netip.MustParseAddr("127.0.0.1"), 22, local, false) != nil || p.calls != 0 {
		t.Fatal("stale, invalid UDP or unknown route reached peer")
	}
	r := attach(n, 2, ip, 22, local, false)
	if r == nil {
		t.Fatal("valid route rejected")
	}
	defer r.close()
	defer p.server.Close()
	app.SetDeadline(time.Now().Add(2 * time.Second))
	p.server.SetDeadline(time.Now().Add(2 * time.Second))
	for _, pair := range [][2]net.Conn{{app, p.server}, {p.server, app}} {
		go pair[0].Write([]byte("ssh"))
		var buf [3]byte
		if _, err := io.ReadFull(pair[1], buf[:]); err != nil || string(buf[:]) != "ssh" {
			t.Fatal("relay failed", err)
		}
	}
	cancel()
	if _, err := app.Read(make([]byte, 1)); err != io.EOF {
		t.Fatal("disconnect did not close active stream", err)
	}
}

type delayedPeer struct {
	fixturePeer
	checks int
}

func (p *delayedPeer) IdentityForIP(ip netip.Addr) (string, string, bool) {
	p.checks++
	return "", "", p.checks > 1
}
func TestFirstSync(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &delayedPeer{}
	n := &network{peer: p, ctx: ctx, syncDeadline: time.Now().Add(time.Second)}
	ip := netip.MustParseAddr("100.99.0.2")
	if !n.knows(ip) || p.checks != 2 {
		t.Fatal("did not await initial map")
	}
	cancel()
	if n.knows(ip) {
		t.Fatal("disconnected peer still routable")
	}
}
