package main

import "C"

import (
	"encoding/json"
	"net/netip"
	"sort"
	"strings"
	"unicode"
	"unsafe"

	"github.com/netbirdio/netbird/client/embed"
	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"
)

// The sole credential sent to the device vault is the enrolled WireGuard
// identity, bound to its management origin. Never serialize the SDK config.
type identity struct {
	Version       int
	ManagementURL string
	PrivateKey    string
}

func (id identity) valid() bool {
	if id.Version != 1 || !validManagement(id.ManagementURL) {
		return false
	}
	key, err := wgtypes.ParseKey(id.PrivateKey)
	return err == nil && key != (wgtypes.Key{})
}

func activeClient() (*embed.Client, *network) {
	state.Lock()
	defer state.Unlock()
	n := state.current
	if n == nil {
		return nil, nil
	}
	client, _ := n.peer.(*embed.Client)
	return client, n
}

// The caller owns the buffer. No pointer outlives this call and a short
// buffer fails the entire request instead of truncating an identity or list.
func writeJSON(out *C.char, capacity C.int, value any) C.int {
	if out == nil || capacity <= 0 {
		return 0
	}
	data, err := json.Marshal(value)
	defer clear(data)
	if err != nil || len(data) > int(capacity) {
		return 0
	}
	return C.int(copy(unsafe.Slice((*byte)(unsafe.Pointer(out)), int(capacity)), data))
}

//export shitty_netbird_identity
func shitty_netbird_identity(out *C.char, capacity C.int) C.int {
	client, n := activeClient()
	if client == nil {
		return 0
	}
	config, err := client.GetConfig()
	if err != nil || config.ManagementURL == nil || n.ctx.Err() != nil {
		return 0
	}
	id := identity{1, config.ManagementURL.String(), config.PrivateKey}
	if !id.valid() {
		return 0
	}
	return writeJSON(out, capacity, id)
}

//export shitty_netbird_restore
func shitty_netbird_restore(data *C.char, size C.int) C.int {
	if data == nil || size <= 0 || size > 8192 {
		return 3
	}
	var id identity
	if err := json.Unmarshal(unsafe.Slice((*byte)(unsafe.Pointer(data)), int(size)), &id); err != nil || !id.valid() {
		return 3
	}
	return start(embed.Options{ManagementURL: id.ManagementURL, PrivateKey: id.PrivateKey})
}

type peerEntry struct {
	Name   string `json:"name"`
	IP     string `json:"ip"`
	Status string `json:"status"`
}

func peerName(raw string) string {
	name := strings.TrimSuffix(strings.TrimSpace(raw), ".")
	if len(name) > 253 || strings.IndexFunc(name, func(r rune) bool { return !unicode.IsPrint(r) }) != -1 {
		return ""
	}
	return name
}

//export shitty_netbird_peers
func shitty_netbird_peers(out *C.char, capacity C.int) C.int {
	client, n := activeClient()
	if client == nil {
		return 0
	}
	status, err := client.Status()
	if err != nil {
		return 0
	}
	// Status can include offline and removed peers. Apply the same active
	// identity check used at dial time. Never expose the full status object.
	peers := make([]peerEntry, 0)
	for _, p := range status.Peers {
		ip, err := netip.ParseAddr(p.IP)
		if err != nil || !ip.Is4() {
			continue
		}
		public, name, known := client.IdentityForIP(ip)
		if !known || public == "" || public != p.PubKey {
			continue
		}
		peers = append(peers, peerEntry{peerName(name), ip.String(), p.ConnStatus.String()})
	}
	sort.Slice(peers, func(i, j int) bool {
		if peers[i].Name == peers[j].Name {
			return peers[i].IP < peers[j].IP
		}
		return peers[i].Name < peers[j].Name
	})
	if n.ctx.Err() != nil {
		return 0
	}
	return writeJSON(out, capacity, peers)
}
