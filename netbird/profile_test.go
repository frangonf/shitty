package main

import (
	"encoding/json"
	"strings"
	"testing"

	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"
)

func TestSavedIdentityRequiresKeyAndOrigin(t *testing.T) {
	key, err := wgtypes.GeneratePrivateKey()
	if err != nil {
		t.Fatal(err)
	}
	saved := identity{1, "https://mgmt.example:443", key.String()}
	if !saved.valid() {
		t.Fatal("valid identity rejected")
	}
	for _, bad := range []identity{
		{2, saved.ManagementURL, key.String()},
		{1, "http://mgmt.example", key.String()},
		{1, "https://user@mgmt.example", key.String()},
		{1, saved.ManagementURL, "invalid"},
		{1, saved.ManagementURL, (wgtypes.Key{}).String()},
	} {
		if bad.valid() {
			t.Fatal("accepted invalid identity")
		}
	}
}

func TestPeerListUsesDisplayFieldsOnly(t *testing.T) {
	if peerName("build.example.") != "build.example" {
		t.Fatal("invalid DNS label")
	}
	for _, bad := range []string{"a\u202eb", "a\nb", strings.Repeat("x", 254)} {
		if peerName(bad) != "" {
			t.Fatal("unsafe name")
		}
	}
	encoded, err := json.Marshal(peerEntry{"a.example", "100.99.0.2", "Connected"})
	if err != nil || string(encoded) != `{"name":"a.example","ip":"100.99.0.2","status":"Connected"}` {
		t.Fatal("unexpected peer fields")
	}
}
