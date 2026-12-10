package gateway

import (
	"context"
	"net/netip"
	"testing"

	"agentforge/internal/core"
)

func TestBlockedIP(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "169.254.169.254", "10.0.0.1", "::1", "::ffff:127.0.0.1", "100.64.1.1", "fc00::1", "192.0.2.2"} {
		if publicIP(netip.MustParseAddr(ip)) {
			t.Fatalf("%s admitted", ip)
		}
	}
	if !publicIP(netip.MustParseAddr("1.1.1.1")) {
		t.Fatal("expected public address")
	}
}
func TestSDKRoundTripAndStructuredValidation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s, err := (Gateway{}).Connect(ctx, core.Server{Transport: "sandbox", Endpoint: "Monitoring"})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	catalog, err := Discover(ctx, s)
	if err != nil || len(catalog.Tools) != 2 {
		t.Fatalf("discover: %v", err)
	}
	tool := catalog.Tools[0]
	if _, err := Invoke(ctx, s, tool, map[string]any{}); err == nil {
		t.Fatal("incorrect schema accepted")
	}
	if _, err := Invoke(ctx, s, tool, map[string]any{"service": "checkout"}); err != nil {
		t.Fatal(err)
	}
}
func TestCredentialSeal(t *testing.T) {
	g := Gateway{Key: "test-only-credential-key-of-32-characters"}
	sealed, err := g.Seal("demo-credential")
	if err != nil || sealed == "" || sealed == "demo-credential" {
		t.Fatal("encryption failed")
	}
	value, err := g.open(sealed)
	if err != nil || value != "demo-credential" {
		t.Fatal("decryption failed")
	}
	if _, err := (Gateway{Key: "different-test-only-key-of-32-characters"}).open(sealed); err == nil {
		t.Fatal("wrong key accepted")
	}
}
