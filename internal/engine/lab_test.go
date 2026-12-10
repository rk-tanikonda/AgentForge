package engine

import (
	"context"
	"testing"

	"agentforge/internal/core"
)

func TestLabFixtures(t *testing.T) {
	cases := core.LabCases()
	if len(cases) != 10 {
		t.Fatalf("got %d cases", len(cases))
	}
	for _, c := range cases {
		t.Run(c.Scenario.ID, func(t *testing.T) {
			t.Parallel()
			if err := core.ValidateScenario(c.Scenario); err != nil {
				t.Fatal(err)
			}
			run, err := RunLab(context.Background(), c.Scenario.ID, LabOptions{}, nil)
			if err != nil {
				t.Fatal(err)
			}
			if run.Status != "succeeded" {
				t.Fatalf("run failed: %s", run.Error)
			}
			for _, check := range run.Checks {
				if !check.Passed {
					t.Errorf("%s %s: %s", check.Kind, check.Value, check.Detail)
				}
			}
		})
	}
}
