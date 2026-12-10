package api

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/models"
	"agentforge/internal/store"
)

// The store commits only successful updates. A repeated request returns the
// previously stored result without rewriting state or consuming quota.
var errAlreadyQueued = errors.New("request already queued")

func (a *App) admit(t scope, cfg core.Config, key string) (core.Run, bool, error) {
	if err := validateIdempotencyKey(key); err != nil {
		return core.Run{}, false, err
	}
	var result core.Run
	err := a.DB.Update(func(s *store.State) error {
		if err := authorizeAdmission(s, t); err != nil {
			return err
		}
		if key != "" {
			for _, previous := range s.Runs {
				if previous.User == t.user.ID && previous.Config.Project == t.project.ID && previous.Key == key {
					result = previous
					return errAlreadyQueued
				}
			}
		}
		prepared, err := prepareRun(s, t, cfg)
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		if err := enforceRunQuota(s, t, now, 1); err != nil {
			return err
		}
		result = enqueueRun(s, t, prepared, key, now)
		return nil
	})
	if errors.Is(err, errAlreadyQueued) {
		return result, true, nil
	}
	return result, false, err
}

func validateIdempotencyKey(key string) error {
	if len(key) > 120 {
		return problem{http.StatusBadRequest, "Idempotency key is too long"}
	}
	return nil
}

func authorizeAdmission(s *store.State, t scope) error {
	if !allowedRole(s.Workspaces[t.workspace.ID].Members[t.user.ID], "editor") {
		return forbidden
	}
	return nil
}

func applyRunDefaults(cfg *core.Config) {
	if cfg.Provider == "" {
		cfg.Provider = "simulator"
	}
	if cfg.Model == "" && cfg.Provider == "simulator" {
		cfg.Model = "incident-simulator"
	}
	if cfg.TimeoutSeconds == 0 {
		cfg.TimeoutSeconds = 25
	}
	if cfg.MaxIterations == 0 {
		cfg.MaxIterations = 12
	}
	if cfg.MaxTokens == 0 {
		cfg.MaxTokens = 32000
	}
}

func prepareRun(s *store.State, t scope, cfg core.Config) (core.Config, error) {
	applyRunDefaults(&cfg)
	cfg.Project = t.project.ID
	if !models.Available(cfg.Provider) || !validModel(cfg.Model) || (t.workspace.Demo && cfg.Provider != "simulator") {
		return cfg, problem{http.StatusBadRequest, "Select a configured provider and model"}
	}
	if cfg.TimeoutSeconds < 1 || cfg.TimeoutSeconds > 120 || cfg.Retries < 0 || cfg.Retries > 3 ||
		cfg.MaxIterations < 1 || cfg.MaxIterations > 24 || cfg.MaxTokens < 1 || cfg.MaxTokens > 250000 ||
		len(cfg.System) > 12000 || len(cfg.ServerIDs) > 12 || len(cfg.AllowedTools) > 64 || len(cfg.DeniedTools) > 64 ||
		cfg.EstimatedUSDPerMillionInput < 0 || cfg.EstimatedUSDPerMillionOutput < 0 ||
		cfg.EstimatedUSDPerMillionInput > 1e6 || cfg.EstimatedUSDPerMillionOutput > 1e6 {
		return cfg, problem{http.StatusBadRequest, "Execution limits are outside the supported ranges"}
	}

	if cfg.ReplayOf != "" {
		source, ok := s.Runs[cfg.ReplayOf]
		if !ok || source.Workspace != t.workspace.ID || source.Config.Project != t.project.ID || !core.Terminal(source.Status) {
			return cfg, missing
		}
		cfg.Scenario, cfg.ServerIDs = source.Config.Scenario, source.Config.ServerIDs
		cfg.AllowedTools, cfg.DeniedTools = source.Config.AllowedTools, source.Config.DeniedTools
		cfg.Retries, cfg.ScenarioID = source.Config.Retries, ""
		if cfg.Task == "" {
			cfg.Task = source.Config.Task
		}
	}
	if cfg.ScenarioID != "" {
		scenario, err := findScenario(s, t.project.ID, cfg.ScenarioID)
		if err != nil {
			return cfg, err
		}
		cfg.Scenario = scenario
	}
	if cfg.Scenario.Name == "" {
		cfg.Scenario.Name = "Custom task"
	}
	if err := core.ValidateScenario(cfg.Scenario); err != nil {
		return cfg, problem{http.StatusBadRequest, err.Error()}
	}
	if cfg.Task == "" {
		cfg.Task = cfg.Scenario.Task
	}
	if strings.TrimSpace(cfg.Task) == "" || len(cfg.Task) > 16000 {
		return cfg, problem{http.StatusBadRequest, "Enter a task of 1–16000 bytes"}
	}
	if cfg.FallbackProvider == "" && cfg.Scenario.Playbook == "fallback" && cfg.Provider == "simulator" {
		cfg.FallbackProvider, cfg.FallbackModel = "simulator", "incident-simulator-secondary"
	}
	if cfg.FallbackProvider != "" && (!models.Available(cfg.FallbackProvider) || !validModel(cfg.FallbackModel) ||
		(t.workspace.Demo && cfg.FallbackProvider != "simulator")) {
		return cfg, problem{http.StatusBadRequest, "Select a configured fallback provider and model"}
	}
	if err := resolveRunServers(s, &cfg); err != nil {
		return cfg, err
	}
	cfg.Task, cfg.System = core.RedactText(cfg.Task), core.RedactText(cfg.System)
	cfg.Scenario.Task = core.RedactText(cfg.Scenario.Task)
	return cfg, nil
}

func validModel(name string) bool {
	return strings.TrimSpace(name) != "" && len(name) <= 120
}

func findScenario(s *store.State, project, id string) (core.Scenario, error) {
	if scenario, ok := s.Scenarios[id]; ok && scenario.Project == project {
		return scenario, nil
	}
	for _, demo := range core.BuiltInScenarios() {
		if demo.ID == id {
			return demo, nil
		}
	}
	return core.Scenario{}, missing
}

func resolveRunServers(s *store.State, cfg *core.Config) error {
	if cfg.ServerIDs == nil {
		// Missing IDs select local fixtures. An explicit empty list stays empty.
		cfg.ServerIDs = []string{}
		for _, server := range s.Servers {
			if server.Project == cfg.Project && server.Transport == "sandbox" {
				cfg.ServerIDs = append(cfg.ServerIDs, server.ID)
			}
		}
		slices.Sort(cfg.ServerIDs)
	}
	seen := make(map[string]bool, len(cfg.ServerIDs))
	for _, id := range cfg.ServerIDs {
		if s.Servers[id].Project != cfg.Project {
			return missing
		}
		if seen[id] {
			return problem{http.StatusBadRequest, "Duplicate server in execution configuration"}
		}
		seen[id] = true
	}
	return nil
}

func enforceRunQuota(s *store.State, t scope, now time.Time, requested int) error {
	var workspaceDaily, userDaily, workspaceActive, totalActive int
	for _, previous := range s.Runs {
		active := !core.Terminal(previous.Status)
		if active {
			totalActive++
		}
		if previous.Workspace != t.workspace.ID {
			continue
		}
		if active {
			workspaceActive++
		}
		if now.Sub(previous.Created) < 24*time.Hour {
			workspaceDaily++
			if previous.User == t.user.ID {
				userDaily++
			}
		}
	}
	if totalActive+requested > 50 || workspaceActive+requested > 8 ||
		workspaceDaily+requested > s.Workspaces[t.workspace.ID].DailyLimit || userDaily+requested > 100 {
		return problem{http.StatusTooManyRequests, "Execution quota or queue limit reached"}
	}
	return nil
}

func enqueueRun(s *store.State, t scope, cfg core.Config, key string, now time.Time) core.Run {
	result := core.Run{
		ID: core.ID(), Workspace: t.workspace.ID, User: t.user.ID, Key: key, Status: "queued",
		Config: cfg, Created: now, Events: []core.Event{}, Checks: []core.Check{},
	}
	s.Runs[result.ID] = result
	audit(s, t.workspace.ID, t.user.ID, "run.queued", result.ID)
	return result
}
