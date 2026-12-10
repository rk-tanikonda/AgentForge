package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"reflect"
	"testing"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/store"
)

func TestMCPExperimentPairsSameTaskAndIsolatesBaseline(t *testing.T) {
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/demo", nil, 201, nil)
	projectPath := server.URL + "/api/projects/" + getProject(t, c, server.URL)
	path := projectPath + "/experiments"
	cfg := core.Config{ScenarioID: "incident", Retries: 1}
	queue := func(cfg core.Config, status int) experimentSummary {
		t.Helper()
		data, err := json.Marshal(cfg)
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequest(http.MethodPost, path, bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", "experiment-test")
		resp, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("got %d, want %d", resp.StatusCode, status)
		}
		var summary experimentSummary
		if err := json.NewDecoder(resp.Body).Decode(&summary); err != nil {
			t.Fatal(err)
		}
		return summary
	}
	first := queue(cfg, http.StatusAccepted)
	if again := queue(cfg, http.StatusOK); again.ID != first.ID {
		t.Fatal("idempotent retry produced a second comparison")
	}
	queue(core.Config{ScenarioID: "database", Retries: 1}, http.StatusConflict)

	var result experimentResult
	call(t, c, "GET", path+"/"+first.ID, nil, 200, &result)
	baseline := await(t, c, projectPath+"/runs/"+result.Baseline.ID)
	connected := await(t, c, projectPath+"/runs/"+result.Connected.ID)
	allPass(t, connected, 8)
	if baseline.Status != "succeeded" || baseline.Config.ServerIDs == nil || len(baseline.Config.ServerIDs) != 0 ||
		has(baseline.Events, "connection", "") || has(baseline.Events, "tool_request", "") {
		t.Fatalf("model-only run dispatched a tool or lost its explicit empty server selection")
	}
	if baseline.Checks[3].Kind != "contains" || baseline.Checks[3].Passed {
		t.Fatal("baseline claimed the fixture root cause without evidence")
	}
	baseline.Config.ServerIDs = connected.Config.ServerIDs
	if !reflect.DeepEqual(connected.Config, baseline.Config) {
		t.Fatal("the comparison changed settings beyond MCP connectivity")
	}
	call(t, c, "GET", path+"/"+first.ID, nil, 200, &result)
	if result.Connected.ToolResponses != 4 || result.Baseline.ToolRequests != 0 {
		t.Fatalf("incorrect evidence counts: connected=%d baseline=%d", result.Connected.ToolResponses, result.Baseline.ToolRequests)
	}

	var history []experimentSummary
	call(t, c, "GET", path, nil, 200, &history)
	if len(history) != 1 || history[0].ID != first.ID {
		t.Fatal("unexpected comparison history")
	}

	other := client()
	call(t, other, "POST", server.URL+"/api/demo", nil, 201, nil)
	call(t, other, "GET", path+"/"+first.ID, nil, 404, nil)
	call(t, other, "GET", path, nil, 404, nil)
}

func TestMCPExperimentReservesQuotaAtomically(t *testing.T) {
	server, db := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/demo", nil, 201, nil)
	project := getProject(t, c, server.URL)
	path := server.URL + "/api/projects/" + project
	if err := db.Update(func(s *store.State) error {
		id := s.Projects[project].Workspace
		workspace := s.Workspaces[id]
		workspace.DailyLimit = 1
		s.Workspaces[id] = workspace
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	call(t, c, "POST", path+"/experiments", core.Config{ScenarioID: "incident", Retries: 1}, 429, nil)
	db.Read(func(s store.State) {
		if len(s.Runs) != 0 || len(s.Experiments) != 0 {
			t.Fatal("the rejected comparison left a partial submission")
		}
	})
	run := start(t, c, path+"/runs", core.Config{ScenarioID: "incident", ServerIDs: []string{}})
	if result := await(t, c, path+"/runs/"+run.ID); result.Status != "succeeded" {
		t.Fatal("a rejected comparison consumed the slot")
	}
}

func TestLiveMCPExperimentIfConfigured(t *testing.T) {
	model := os.Getenv("AGENTFORGE_TEST_IMPACT_MODEL")
	if model == "" {
		t.Skip("Set AGENTFORGE_TEST_IMPACT_MODEL to a running Ollama model")
	}
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/signup", credentials{"impact-test@example.org", "sample-password-for-test"}, 201, nil)
	project := server.URL + "/api/projects/" + getProject(t, c, server.URL)
	var comparison experimentSummary
	call(t, c, "POST", project+"/experiments", core.Config{
		Provider: "ollama", Model: model, TimeoutSeconds: 90, ServerIDs: nil, AllowedTools: []string{"get_alert"},
		Task:     "For the checkout service, call get_alert with service set to checkout when available. Respond with the incident ID from that response. If you have no tool data, respond with UNKNOWN.",
		Scenario: core.Scenario{Name: "Live alert lookup", Assertions: []core.Assertion{{Kind: "contains", Value: "INC-1042"}}},
	}, 202, &comparison)
	for deadline := time.Now().Add(95 * time.Second); time.Now().Before(deadline); {
		var result experimentResult
		call(t, c, "GET", project+"/experiments/"+comparison.ID, nil, 200, &result)
		if core.Terminal(result.ConnectedStatus) && core.Terminal(result.BaselineStatus) {
			if result.ConnectedStatus != "succeeded" || result.BaselineStatus != "succeeded" ||
				result.Connected.ToolResponses != 1 || result.Baseline.ToolRequests != 0 ||
				len(result.Connected.Checks) != 1 || !result.Connected.Checks[0].Passed ||
				len(result.Baseline.Checks) != 1 || result.Baseline.Checks[0].Passed {
				t.Fatalf("different results than expected: %+v", result)
			}
			t.Logf("%s connected answer %q, baseline answer %q", model, result.Connected.Output, result.Baseline.Output)
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
	t.Fatal("live comparison did not finish")
}
