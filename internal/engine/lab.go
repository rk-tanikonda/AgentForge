package engine

import (
	"context"
	"errors"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
)

type LabOptions struct {
	Provider      string
	Model         string
	FallbackModel string
	Baseline      bool
}

// RunLab uses the same execution loop, MCP SDK, policy and evaluator as a
// workspace run. Case data and state remain isolated for each invocation.
func RunLab(ctx context.Context, id string, options LabOptions, onEvent func(core.Event)) (core.Run, error) {
	testCase, ok := core.FindLabCase(id)
	if !ok {
		return core.Run{}, errors.New("unknown lab case")
	}
	if options.Provider == "" {
		options.Provider, options.Model = "simulator", "incident-simulator"
	}
	db := store.NewMemory()
	cfg := core.Config{
		Project: "fixture-lab", Scenario: testCase.Scenario, Task: testCase.Scenario.Task,
		Provider: options.Provider, Model: options.Model, Retries: 1, MaxTokens: 32000,
		TimeoutSeconds: 65, MaxIterations: 14, ServerIDs: []string{},
	}
	if testCase.Scenario.Playbook == "fallback" {
		if options.Provider == "simulator" {
			options.FallbackModel = "incident-simulator-secondary"
		}
		if options.FallbackModel != "" {
			cfg.FallbackProvider, cfg.FallbackModel = options.Provider, options.FallbackModel
		}
	}
	if err := db.Update(func(s *store.State) error {
		if !options.Baseline {
			for _, name := range gateway.Fixtures {
				s.Servers[name] = core.Server{ID: name, Project: cfg.Project, Name: name, Transport: "sandbox", Endpoint: name}
				cfg.ServerIDs = append(cfg.ServerIDs, name)
			}
		}
		return nil
	}); err != nil {
		return core.Run{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(cfg.TimeoutSeconds)*time.Second)
	defer cancel()
	runner := Engine{DB: db}
	return runner.executeRun(ctx, core.Run{
		ID: core.ID(), Workspace: "fixture-lab", Config: cfg, Created: time.Now().UTC(),
		Events: []core.Event{}, Checks: []core.Check{},
	}, onEvent, false), nil
}
