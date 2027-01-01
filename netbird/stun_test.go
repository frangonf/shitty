package main

import (
	"errors"
	"io"
	"testing"

	"github.com/pion/stun/v3"
)

// GHSA-34rh-wp3j-6cxc. An empty address at the end of a STUN reply used to
// panic. This fails if the patched copy in stun/ is dropped too early.
func TestShortSTUNAddressIsAnError(t *testing.T) {
	raw := []byte{
		0x01, 0x01, 0x00, 0x04, // binding success with four more bytes
		0x21, 0x12, 0xA4, 0x42, // magic cookie
		0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		0x00, 0x20, 0x00, 0x00, // XOR-MAPPED-ADDRESS without a value
	}
	message := stun.New()
	message.Raw = raw[:len(raw):len(raw)]
	if err := message.Decode(); err != nil {
		t.Fatal(err)
	}
	var address stun.XORMappedAddress
	if err := address.GetFrom(message); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("unexpected result: %v", err)
	}
}
