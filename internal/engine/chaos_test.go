package engine

import (
	"context"
	"testing"
	"time"

	"agentforge/internal/core"
)

func TestSeedPhaseAndLimit(t *testing.T) {
	rules := []core.Fault{{Target: "query_metrics", Kind: "503", Phase: "before", Limit: 2, Probability: .5}}
	a, b := faultEngine{rules: rules, seed: 3}, faultEngine{rules: rules, seed: 3}
	hits := 0
	for range 100 {
		if _, yes := a.match("query_metrics", "after"); yes {
			t.Fatal("wrong phase injected")
		}
		_, yes := a.match("query_metrics", "before")
		_, again := b.match("query_metrics", "before")
		if yes != again {
			t.Fatal("non-reproducible fault")
		}
		if yes {
			hits++
		}
	}
	if hits != 2 {
		t.Fatalf("expected exactly two injections, got %d", hits)
	}
}
func TestDelayHonorsDeadline(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if wait(ctx, time.Hour) {
		t.Fatal("cancelled delay succeeded")
	}
}
