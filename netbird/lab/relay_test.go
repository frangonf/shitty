//go:build linux

// Disposable two-peer network. Only management is synthetic. Both clients,
// signaling, WebSocket relay and WireGuard are upstream NetBird implementations.
package lab

import (
	"context"
	"crypto/sha256"
	"encoding/pem"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/golang/protobuf/proto"
	"github.com/netbirdio/netbird/client/embed"
	"github.com/netbirdio/netbird/encryption"
	relay "github.com/netbirdio/netbird/relay/server"
	"github.com/netbirdio/netbird/relay/server/listener/ws"
	pb "github.com/netbirdio/netbird/shared/management/proto"
	"github.com/netbirdio/netbird/shared/relay/auth"
	"github.com/netbirdio/netbird/shared/relay/auth/hmac"
	sp "github.com/netbirdio/netbird/shared/signal/proto"
	signal "github.com/netbirdio/netbird/signal/server"
	"go.opentelemetry.io/otel"
	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type management struct {
	pb.UnimplementedManagementServiceServer
	sync.Mutex
	key    wgtypes.Key
	config *pb.NetbirdConfig
	peers  [2]string
	ready  chan struct{}
}

func (m *management) GetServerKey(context.Context, *pb.Empty) (*pb.ServerKeyResponse, error) {
	return &pb.ServerKeyResponse{Key: m.key.PublicKey().String()}, nil
}
func (m *management) IsHealthy(context.Context, *pb.Empty) (*pb.Empty, error) {
	return &pb.Empty{}, nil
}

func (m *management) reply(key string, data proto.Message) (*pb.EncryptedMessage, error) {
	recipient, err := wgtypes.ParseKey(key)
	if err != nil {
		return nil, err
	}
	body, err := encryption.EncryptMessage(recipient, m.key, data)
	return &pb.EncryptedMessage{Body: body, WgPubKey: m.key.PublicKey().String()}, err
}

func ip(i int) string { return fmt.Sprintf("100.99.0.%d", i+1) }
func config(i int) *pb.PeerConfig {
	return &pb.PeerConfig{Address: ip(i) + "/16", Fqdn: fmt.Sprintf("peer%d.shitty.test", i)}
}
func (m *management) Login(_ context.Context, msg *pb.EncryptedMessage) (*pb.EncryptedMessage, error) {
	public, err := wgtypes.ParseKey(msg.WgPubKey)
	if err != nil {
		return nil, err
	}
	var req pb.LoginRequest
	if err := encryption.DecryptMessage(public, m.key, msg.Body, &req); err != nil {
		return nil, err
	}
	m.Lock()
	defer m.Unlock()
	for i, peer := range m.peers {
		if peer == "" && req.SetupKey == fmt.Sprintf("00000000-0000-4000-8000-00000000000%d", i+1) {
			m.peers[i] = msg.WgPubKey
			if m.peers[1-i] != "" {
				close(m.ready)
			}
		}
		if msg.WgPubKey == m.peers[i] {
			return m.reply(msg.WgPubKey, &pb.LoginResponse{NetbirdConfig: m.config, PeerConfig: config(i)})
		}
	}
	return nil, status.Error(codes.PermissionDenied, "unknown fixture peer")
}
func (m *management) Sync(msg *pb.EncryptedMessage, stream pb.ManagementService_SyncServer) error {
	select {
	case <-stream.Context().Done():
		return stream.Context().Err()
	case <-m.ready:
	}
	for i, peer := range m.peers {
		if peer != msg.WgPubKey {
			continue
		}
		other := 1 - i
		network := &pb.NetworkMap{Serial: 1, PeerConfig: config(i), RoutesFirewallRulesIsEmpty: true,
			RemotePeers: []*pb.RemotePeerConfig{{WgPubKey: m.peers[other], AllowedIps: []string{ip(other) + "/32"}, Fqdn: config(other).Fqdn}}}
		for _, protocol := range []pb.RuleProtocol{pb.RuleProtocol_TCP, pb.RuleProtocol_UDP} {
			dir := pb.RuleDirection_OUT
			if i == 1 {
				dir = pb.RuleDirection_IN
			}
			network.FirewallRules = append(network.FirewallRules, &pb.FirewallRule{PeerIP: ip(other), Direction: dir, Action: pb.RuleAction_ACCEPT, Protocol: protocol})
		}
		response, err := m.reply(peer, &pb.SyncResponse{NetbirdConfig: m.config, NetworkMap: network})
		if err != nil {
			return err
		}
		if err := stream.Send(response); err != nil {
			return err
		}
		<-stream.Context().Done()
		return nil
	}
	return status.Error(codes.PermissionDenied, "unknown peer")
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestRelay(t *testing.T) {
	if os.Getenv("SHITTY_NETBIRD_LAB") != "1" {
		t.Skip("use mise run test:netbird:relay")
	}
	dir := t.TempDir()
	mux := http.NewServeMux()
	srv := httptest.NewUnstartedServer(mux)
	defer srv.CloseClientConnections()
	defer srv.Listener.Close()
	addr := srv.Listener.Addr().String()
	key, err := wgtypes.GeneratePrivateKey()
	check(t, err)
	secret, err := wgtypes.GenerateKey()
	check(t, err)
	token, err := hmac.NewTimedHMAC(string(secret[:]), 10*time.Minute).GenerateToken(sha256.New)
	check(t, err)
	services := grpc.NewServer()
	defer services.Stop()
	meter := otel.Meter("shitty-test")
	signalServer, err := signal.NewServer(context.Background(), meter)
	check(t, err)
	sp.RegisterSignalExchangeServer(services, signalServer)
	pb.RegisterManagementServiceServer(services, &management{key: key, ready: make(chan struct{}), config: &pb.NetbirdConfig{
		Signal: &pb.HostConfig{Uri: addr, Protocol: pb.HostConfig_HTTPS},
		Relay:  &pb.RelayConfig{Urls: []string{"rels://" + addr}, TokenPayload: token.Payload, TokenSignature: token.Signature},
	}})
	router, err := relay.NewServer(relay.Config{Meter: meter, TLSSupport: true, ExposedAddress: addr, AuthValidator: auth.NewTimedHMACValidator(secret[:])})
	check(t, err)
	mux.Handle("/", services)
	mux.HandleFunc("/relay", func(w http.ResponseWriter, r *http.Request) {
		remote, err := net.ResolveTCPAddr("tcp", r.RemoteAddr)
		if err != nil {
			return
		}
		socket, err := websocket.Accept(w, r, nil)
		if err == nil {
			router.RelayAccept()(ws.NewConn(socket, remote))
		}
	})
	srv.EnableHTTP2 = true
	srv.StartTLS()
	cert := filepath.Join(dir, "fixture.crt")
	check(t, os.WriteFile(cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw}), 0600))
	t.Setenv("SSL_CERT_FILE", cert)
	t.Setenv("NB_FORCE_RELAY", "true")
	t.Setenv("SHITTY_FIXTURE", dir)
	t.Setenv("SHITTY_MANAGEMENT", srv.URL)
	client, err := embed.New(embed.Options{DeviceName: "fixture", ManagementURL: srv.URL, SetupKey: "00000000-0000-4000-8000-000000000002", LogOutput: io.Discard, DisableIPv6: true})
	check(t, err)
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	cargo := exec.CommandContext(ctx, "cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "--locked", "--lib", "embedded_netbird_ssh_and_mosh", "--", "--ignored", "--nocapture")
	cargo.Dir = "../.."
	cargo.Stdout, cargo.Stderr = os.Stdout, os.Stderr
	check(t, cargo.Start())
	done := make(chan error, 1)
	go func() { done <- cargo.Wait() }()
	started := make(chan error, 1)
	go func() { started <- client.Start(ctx) }()
	select {
	case err := <-done:
		t.Fatalf("Rust test exited before enrollment: %v", err)
	case err := <-started:
		check(t, err)
	}
	defer client.Stop(context.Background())
	listener, err := client.ListenTCP(":22")
	check(t, err)
	defer listener.Close()
	packets, err := client.ListenUDP(":61000")
	check(t, err)
	defer packets.Close()
	go serveSSH(listener, dir)
	go serveMosh(packets, dir)
	check(t, os.WriteFile(filepath.Join(dir, "ready"), nil, 0600))
	check(t, <-done)
}

// The Rust fixture selects ephemeral loopback ports for its SSH server and
// packet-loss relay. The other peer can only reach these two local services.
func target(dir, protocol string) (net.Conn, error) {
	raw, err := os.ReadFile(filepath.Join(dir, protocol))
	if err != nil {
		return nil, err
	}
	port, err := strconv.ParseUint(string(raw), 10, 16)
	if err != nil || port < 1024 {
		return nil, fmt.Errorf("invalid test port")
	}
	return net.Dial(protocol, fmt.Sprintf("127.0.0.1:%d", port))
}

func serveSSH(listener net.Listener, dir string) {
	for {
		remote, err := listener.Accept()
		if err != nil {
			return
		}
		go func() {
			defer remote.Close()
			local, err := target(dir, "tcp")
			if err != nil {
				return
			}
			defer local.Close()
			go io.Copy(local, remote)
			io.Copy(remote, local)
		}()
	}
}
func serveMosh(conn net.PacketConn, dir string) {
	buf := make([]byte, 65535)
	n, remote, err := conn.ReadFrom(buf)
	if err != nil {
		return
	}
	local, err := target(dir, "udp")
	if err != nil {
		return
	}
	defer local.Close()
	go func() {
		replies := make([]byte, 65535)
		for {
			n, err := local.Read(replies)
			if err != nil {
				return
			}
			if _, err := conn.WriteTo(replies[:n], remote); err != nil {
				return
			}
		}
	}()
	for err == nil {
		if _, err := local.Write(buf[:n]); err != nil {
			return
		}
		n, _, err = conn.ReadFrom(buf)
	}
}
