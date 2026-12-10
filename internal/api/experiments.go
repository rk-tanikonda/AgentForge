package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/store"
)

type experimentSummary struct {
	ID              string    `json:"id"`
	Created         time.Time `json:"created"`
	Scenario        string    `json:"scenario"`
	Provider        string    `json:"provider"`
	Model           string    `json:"model"`
	ConnectedStatus string    `json:"connectedStatus"`
	BaselineStatus  string    `json:"baselineStatus"`
}

type experimentArm struct {
	ID            string       `json:"id"`
	Status        string       `json:"status"`
	ModelVersion  string       `json:"modelVersion,omitempty"`
	Output        string       `json:"output,omitempty"`
	Error         string       `json:"error,omitempty"`
	Checks        []core.Check `json:"checks"`
	ToolRequests  int          `json:"toolRequests"`
	ToolResponses int          `json:"toolResponses"`
	DurationMS    int64        `json:"durationMs"`
	Tokens        int          `json:"tokens"`
	CostUSD       *float64     `json:"costUsd,omitempty"`
}

type experimentResult struct {
	experimentSummary
	Connected experimentArm `json:"connected"`
	Baseline  experimentArm `json:"baseline"`
}

func summarizeExperiment(s store.State, e core.Experiment) experimentSummary {
	connected := s.Runs[e.Connected]
	return experimentSummary{
		ID: e.ID, Created: e.Created, Scenario: connected.Config.Scenario.Name,
		Provider: connected.Config.Provider, Model: connected.Config.Model,
		ConnectedStatus: connected.Status, BaselineStatus: s.Runs[e.Baseline].Status,
	}
}

func summarizeArm(run core.Run) experimentArm {
	view := experimentArm{
		ID: run.ID, Status: run.Status, ModelVersion: run.ModelVersion, Output: run.Output, Error: run.Error,
		Checks: run.Checks, DurationMS: run.DurationMS, Tokens: run.InputTokens + run.OutputTokens, CostUSD: run.CostUSD,
	}
	for _, event := range run.Events {
		switch event.Kind {
		case "tool_request":
			view.ToolRequests++
		case "tool_response":
			view.ToolResponses++
		}
	}
	return view
}

func (a *App) listExperiments(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	items := []experimentSummary{}
	a.DB.Read(func(s store.State) {
		for _, e := range s.Experiments {
			if e.Workspace == t.workspace.ID && e.Project == t.project.ID {
				items = append(items, summarizeExperiment(s, e))
			}
		}
	})
	slices.SortFunc(items, func(a, b experimentSummary) int {
		if diff := b.Created.Compare(a.Created); diff != 0 {
			return diff
		}
		return strings.Compare(a.ID, b.ID)
	})
	write(w, http.StatusOK, items[:min(len(items), 30)])
}

func (a *App) getExperiment(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	var result experimentResult
	a.DB.Read(func(s store.State) {
		e := s.Experiments[r.PathValue("experiment")]
		if e.Workspace == t.workspace.ID && e.Project == t.project.ID {
			result = experimentResult{summarizeExperiment(s, e), summarizeArm(s.Runs[e.Connected]), summarizeArm(s.Runs[e.Baseline])}
		}
	})
	if result.ID == "" {
		fail(w, missing)
		return
	}
	write(w, http.StatusOK, result)
}

func (a *App) startExperiment(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	var cfg core.Config
	if !decode(w, r, &cfg) {
		return
	}
	if cfg.ReplayOf != "" {
		fail(w, problem{http.StatusBadRequest, "An MCP comparison requires a new run"})
		return
	}
	key := r.Header.Get("Idempotency-Key")
	if err := validateIdempotencyKey(key); err != nil {
		fail(w, err)
		return
	}

	encoded, err := json.Marshal(cfg)
	if err != nil {
		fail(w, err)
		return
	}
	fingerprint := digest(string(encoded))
	var result experimentSummary
	err = a.DB.Update(func(s *store.State) error {
		if err := authorizeAdmission(s, t); err != nil {
			return err
		}
		if key != "" {
			for _, previous := range s.Experiments {
				if previous.Project == t.project.ID && previous.User == t.user.ID && previous.Key == key {
					if previous.Fingerprint != fingerprint {
						return problem{http.StatusConflict, "Idempotency key already refers to a different comparison"}
					}
					result = summarizeExperiment(*s, previous)
					return errAlreadyQueued
				}
			}
		}
		prepared, err := prepareRun(s, t, cfg)
		if err != nil {
			return err
		}
		if len(prepared.ServerIDs) == 0 {
			return problem{http.StatusBadRequest, "Select at least one MCP connection for the connected run"}
		}
		now := time.Now().UTC()
		if err := enforceRunQuota(s, t, now, 2); err != nil {
			return err
		}

		baseline := prepared
		baseline.ServerIDs = []string{}
		baselineRun := enqueueRun(s, t, baseline, "", now)
		connectedRun := enqueueRun(s, t, prepared, "", now)
		e := core.Experiment{
			ID: core.ID(), Workspace: t.workspace.ID, Project: t.project.ID, User: t.user.ID,
			Key: key, Fingerprint: fingerprint, Created: now, Connected: connectedRun.ID, Baseline: baselineRun.ID,
		}
		s.Experiments[e.ID] = e
		result = summarizeExperiment(*s, e)
		return nil
	})
	if errors.Is(err, errAlreadyQueued) {
		write(w, http.StatusOK, result)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	write(w, http.StatusAccepted, result)
}
