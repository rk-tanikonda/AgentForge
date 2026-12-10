package api

import (
	"math"
	"net/http"
	"slices"

	"agentforge/internal/core"
)

type Stats struct {
	Total         int            `json:"total"`
	Succeeded     int            `json:"succeeded"`
	Failed        int            `json:"failed"`
	Cancelled     int            `json:"cancelled"`
	AverageMS     int64          `json:"averageMs"`
	P95MS         int64          `json:"p95Ms"`
	ToolErrors    map[string]int `json:"toolErrors"`
	FaultRuns     int            `json:"faultRuns"`
	Recovered     int            `json:"recovered"`
	PolicyDenials int            `json:"policyDenials"`
	Regressions   int            `json:"regressions"`
	Tokens        int            `json:"tokens"`
	Cost          *float64       `json:"costUsd"`
	Activity      map[string]int `json:"activity"`
}

func (a *App) usage(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	items := a.filtered(t, r)
	m := Stats{Total: len(items), ToolErrors: map[string]int{}, Activity: map[string]int{}}
	var times []int64
	var sum int64
	prior := map[string]bool{}
	for i := len(items) - 1; i >= 0; i-- {
		run := items[i]
		m.Activity[run.Created.UTC().Format("2006-01-02")]++
		switch run.Status {
		case "succeeded":
			m.Succeeded++
		case "failed":
			m.Failed++
		case "cancelled":
			m.Cancelled++
		}
		if core.Terminal(run.Status) {
			times = append(times, run.DurationMS)
			sum += run.DurationMS
		}
		m.Tokens += run.InputTokens + run.OutputTokens
		if run.CostUSD != nil {
			if m.Cost == nil {
				m.Cost = new(float64)
			}
			*m.Cost += *run.CostUSD
		}
		fault := false
		for _, event := range run.Events {
			switch event.Kind {
			case "tool_error":
				if event.Tool != "" {
					m.ToolErrors[event.Tool]++
				}
			case "fault":
				fault = true
			case "policy_denied":
				m.PolicyDenials++
			}
		}
		if fault {
			m.FaultRuns++
			if core.Recovered(run) {
				m.Recovered++
			}
		}
		if run.Status == "cancelled" {
			continue
		}
		scenarioKey := run.Config.Scenario.ID
		if scenarioKey == "" {
			scenarioKey = run.Config.Scenario.Name
		}
		for _, check := range run.Checks {
			key := scenarioKey + "\x00" + run.Config.Provider + "\x00" + run.Config.Model + "\x00" + check.Kind + "\x00" + check.Value
			if prior[key] && !check.Passed {
				m.Regressions++
			}
			prior[key] = check.Passed
		}
	}
	if len(times) > 0 {
		slices.Sort(times)
		m.AverageMS = sum / int64(len(times))
		m.P95MS = times[int(math.Ceil(float64(len(times))*.95))-1]
	}
	write(w, 200, m)
}
