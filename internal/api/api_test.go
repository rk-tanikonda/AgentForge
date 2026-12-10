package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/engine"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func buildTest(t *testing.T) (*httptest.Server, *store.Store) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "state.json")
	ctx, cancel := context.WithCancel(context.Background())
	db, err := store.Open(ctx, path, "")
	if err != nil {
		t.Fatal(err)
	}
	g := gateway.Gateway{}
	e := &engine.Engine{DB: db, Gateway: g}
	if err := e.Start(ctx, 4); err != nil {
		t.Fatal(err)
	}
	a := &App{DB: db, Engine: e, Gateway: g, Demo: true, Signup: true}
	server := httptest.NewServer(a.Handler(http.NotFoundHandler()))
	t.Cleanup(func() { server.Close(); cancel(); e.Wait(); db.Close() })
	return server, db
}

func client() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar, Timeout: 12 * time.Second}
}

func call(t *testing.T, c *http.Client, method, url string, payload any, status int, out any) {
	t.Helper()
	resp, err := do(c, method, url, payload)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != status {
		var body any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		t.Fatalf("%s %s: got %d, want %d (%v)", method, url, resp.StatusCode, status, body)
	}
	if out != nil {
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
			t.Fatal(err)
		}
	}
}

func do(c *http.Client, method, url string, payload any) (*http.Response, error) {
	data, _ := json.Marshal(payload)
	req, err := http.NewRequest(method, url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	return c.Do(req)
}

func getProject(t *testing.T, c *http.Client, base string) string {
	t.Helper()
	var session struct {
		Workspaces []struct{ Projects []core.Project }
	}
	call(t, c, "GET", base+"/api/session", nil, 200, &session)
	return session.Workspaces[0].Projects[0].ID
}

func start(t *testing.T, c *http.Client, path string, cfg core.Config) core.Run {
	t.Helper()
	var run core.Run
	call(t, c, "POST", path, cfg, 202, &run)
	return run
}

func await(t *testing.T, c *http.Client, path string) core.Run {
	t.Helper()
	for deadline := time.Now().Add(40 * time.Second); time.Now().Before(deadline); {
		var run core.Run
		call(t, c, "GET", path, nil, 200, &run)
		if core.Terminal(run.Status) {
			return run
		}
		time.Sleep(45 * time.Millisecond)
	}
	t.Fatal("execution did not finish")
	return core.Run{}
}

func has(events []core.Event, kind, name string) bool {
	return slices.ContainsFunc(events, func(e core.Event) bool { return e.Kind == kind && (name == "" || e.Tool == name) })
}
func allPass(t *testing.T, r core.Run, n int) {
	t.Helper()
	if r.Status != "succeeded" || len(r.Checks) != n {
		t.Fatalf("status=%s error=%s checks=%+v", r.Status, r.Error, r.Checks)
	}
	for _, check := range r.Checks {
		if !check.Passed {
			t.Fatalf("failed check %+v", check)
		}
	}
}

func TestIncidentReplayAndTenantIsolation(t *testing.T) {
	server, db := buildTest(t)
	base := server.URL
	c := client()
	call(t, c, "POST", base+"/api/demo", nil, 201, nil)
	project := getProject(t, c, base)
	path := base + "/api/projects/" + project + "/runs"
	run := start(t, c, path, core.Config{ScenarioID: "incident", Retries: 1})
	live := await(t, c, path+"/"+run.ID)
	allPass(t, live, 8)
	for _, e := range [][2]string{{"fault", "query_metrics"}, {"retry", "query_metrics"}, {"fallback", "read_failures"}, {"policy_denied", "close_incident"}, {"snapshot", "read_failures"}} {
		if !has(live.Events, e[0], e[1]) {
			t.Fatalf("missing event %v", e)
		}
	}
	if has(live.Events, "tool_request", "close_incident") {
		t.Fatal("denied tool was dispatched")
	}
	replay := start(t, c, path, core.Config{ReplayOf: live.ID})
	replayed := await(t, c, path+"/"+replay.ID)
	allPass(t, replayed, 8)
	if has(replayed.Events, "connection", "") || !has(replayed.Events, "replay", "") || replayed.Output != live.Output {
		t.Fatal("replay did not use the recorded workflow")
	}
	db.Read(func(s store.State) {
		if len(s.Runs[live.ID].Checks) != 8 {
			t.Fatal("checks were not persisted")
		}
	})
	other := client()
	call(t, other, "POST", base+"/api/demo", nil, 201, nil)
	call(t, other, "GET", path+"/"+run.ID, nil, 404, nil)
	call(t, other, "GET", path+"/"+run.ID+"/events", nil, 404, nil)
	call(t, other, "POST", path, core.Config{ScenarioID: "incident"}, 404, nil)
}

func TestAllSandboxVariantsAndQueueLoad(t *testing.T) {
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/demo", nil, 201, nil)
	path := server.URL + "/api/projects/" + getProject(t, c, server.URL) + "/runs"
	scenarios := core.Demos()[1:]
	var requests sync.WaitGroup
	for _, scenario := range scenarios {
		requests.Go(func() {
			r := start(t, c, path, core.Config{ScenarioID: scenario.ID, Retries: 1})
			allPass(t, await(t, c, path+"/"+r.ID), len(scenario.Assertions))
		})
	}
	requests.Wait()
}

func TestTimeoutAndCancellation(t *testing.T) {
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/demo", nil, 201, nil)
	path := server.URL + "/api/projects/" + getProject(t, c, server.URL) + "/runs"
	s := core.Demos()[0]
	s.Faults = []core.Fault{{Target: "query_metrics", Kind: "timeout", Phase: "before", Probability: 1, Limit: 1, DelayMS: 30}}
	r := start(t, c, path, core.Config{Scenario: s, Retries: 1})
	r = await(t, c, path+"/"+r.ID)
	if !has(r.Events, "fault", "query_metrics") || !has(r.Events, "retry", "query_metrics") {
		t.Fatal("timeout and retry missing")
	}
	s.Faults = []core.Fault{{Target: "get_alert", Kind: "latency", Phase: "before", Probability: 1, Limit: 1, DelayMS: 10000}}
	r = start(t, c, path, core.Config{Scenario: s})
	seenFault := false
	for i := 0; i < 45; i++ {
		call(t, c, "GET", path+"/"+r.ID, nil, 200, &r)
		if has(r.Events, "fault", "get_alert") {
			seenFault = true
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if !seenFault {
		t.Fatal("worker never entered the injected delay")
	}
	started := time.Now()
	call(t, c, "POST", path+"/"+r.ID+"/cancel", nil, 204, nil)
	r = await(t, c, path+"/"+r.ID)
	if r.Status != "cancelled" || time.Since(started) > time.Second {
		t.Fatal("cancellation failed")
	}
}

func TestRegistryAndRBAC(t *testing.T) {
	server, _ := buildTest(t)
	owner := client()
	viewer := client()
	base := server.URL
	for _, pair := range []struct {
		c     *http.Client
		email string
	}{{owner, "owner@example.org"}, {viewer, "viewer@example.org"}} {
		call(t, pair.c, "POST", base+"/api/signup", credentials{pair.email, "sample-password-for-test"}, 201, nil)
	}
	var session struct{ Workspaces []core.Workspace }
	call(t, owner, "GET", base+"/api/session", nil, 200, &session)
	id := session.Workspaces[0].ID
	var project core.Project
	call(t, owner, "POST", base+"/api/workspaces/"+id+"/projects", map[string]string{"name": "Smoke test"}, 201, &project)
	path := base + "/api/projects/" + project.ID
	call(t, owner, "POST", path+"/servers", core.Server{Name: "Local network", Transport: "http", Endpoint: "https://127.0.0.1/mcp"}, 400, nil)
	var view projectView
	call(t, owner, "GET", path, nil, 200, &view)
	incident := view.Servers[slices.IndexFunc(view.Servers, func(s core.Server) bool { return s.Endpoint == "Incidents" })]
	srv := path + "/servers/" + incident.ID
	call(t, owner, "DELETE", srv, nil, 204, nil)
	call(t, owner, "POST", path+"/servers", core.Server{Name: "Incident fixture", Transport: "sandbox", Endpoint: "Incidents"}, 201, &incident)
	srv = path + "/servers/" + incident.ID
	var catalog gateway.Catalog
	call(t, owner, "POST", srv+"/discover", nil, 200, &catalog)
	if len(catalog.Tools) != 2 || len(catalog.Resources) != 1 || len(catalog.Prompts) != 1 || catalog.Protocol == "" {
		t.Fatalf("invalid catalog %+v", catalog)
	}
	call(t, owner, "POST", srv+"/invoke", map[string]any{"tool": "get_alert", "arguments": map[string]string{"service": "checkout"}}, 200, nil)
	call(t, owner, "POST", srv+"/invoke", map[string]string{"tool": "close_incident"}, 403, nil)
	call(t, owner, "PATCH", base+"/api/workspaces/"+id, map[string]string{"email": "viewer@example.org", "role": "viewer"}, 204, nil)
	call(t, viewer, "GET", path, nil, 200, nil)
	call(t, viewer, "POST", path+"/runs", core.Config{ScenarioID: "incident"}, 403, nil)
	call(t, viewer, "POST", srv+"/invoke", map[string]string{"tool": "get_alert"}, 403, nil)
}

type authTransport struct{ token string }

func (a authTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+a.token)
	return http.DefaultTransport.RoundTrip(r)
}

func TestPlatformMCP(t *testing.T) {
	server, _ := buildTest(t)
	base := server.URL
	c := client()
	call(t, c, "POST", base+"/api/demo", nil, 201, nil)
	p := getProject(t, c, base)
	var token map[string]string
	call(t, c, "POST", base+"/api/token", nil, 201, &token)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	m := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	session, err := m.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: base + "/mcp", DisableStandaloneSSE: true,
		HTTPClient: &http.Client{Transport: authTransport{token["token"]}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "start_sandbox_run", Arguments: map[string]string{"project": p, "scenario": "incident"}})
	if err != nil || result.IsError {
		t.Fatalf("MCP tool call failed: %v %+v", err, result)
	}
	res := result.StructuredContent.(map[string]any)
	run := await(t, c, base+"/api/projects/"+p+"/runs/"+res["id"].(string))
	allPass(t, run, 8)
}

func TestOllamaAdapterComparison(t *testing.T) {
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Model    string
			Messages []struct{ Role string }
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		message := map[string]any{"content": "checkout results from " + req.Model}
		if req.Messages[len(req.Messages)-1].Role == "user" {
			message = map[string]any{"tool_calls": []any{map[string]any{"id": "request_1", "type": "function", "function": map[string]any{"name": "get_alert", "arguments": map[string]string{"service": "checkout"}}}}}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"model": req.Model, "message": message, "prompt_eval_count": 33, "eval_count": 9})
	}))
	defer model.Close()
	t.Setenv("OLLAMA_BASE_URL", model.URL+"/v1")
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/signup", credentials{"model@example.org", "sample-password-for-test"}, 201, nil)
	path := server.URL + "/api/projects/" + getProject(t, c, server.URL) + "/runs"
	for _, name := range []string{"test-model-a", "test-model-b"} {
		r := start(t, c, path, core.Config{Provider: "ollama", Model: name, Task: "Investigate checkout"})
		r = await(t, c, path+"/"+r.ID)
		if r.Status != "succeeded" || r.ModelVersion != name || r.InputTokens != 66 || !has(r.Events, "tool_response", "get_alert") {
			t.Fatalf("live adapter outcome: %s %s (%s)", r.Status, r.Error, r.Output)
		}
	}
}

func TestOllamaIfConfigured(t *testing.T) {
	models := strings.Fields(os.Getenv("AGENTFORGE_TEST_OLLAMA_MODELS"))
	if len(models) == 0 {
		t.Skip("Set AGENTFORGE_TEST_OLLAMA_MODELS to verify installed local models")
	}
	server, _ := buildTest(t)
	c := client()
	call(t, c, "POST", server.URL+"/api/signup", credentials{"ollama@example.org", "sample-password-for-test"}, 201, nil)
	path := server.URL + "/api/projects/" + getProject(t, c, server.URL) + "/runs"
	for _, model := range models {
		t.Run(model, func(t *testing.T) {
			r := start(t, c, path, core.Config{Provider: "ollama", Model: model, TimeoutSeconds: 36,
				Task:         "Use the get_alert function once with service set to checkout. Then give the incident ID from that response.",
				AllowedTools: []string{"get_alert"},
				Scenario: core.Scenario{Name: "Live provider smoke", Assertions: []core.Assertion{
					{Kind: "required_tool", Value: "get_alert"}, {Kind: "contains", Value: "INC-1042"},
				}},
			})
			r = await(t, c, path+"/"+r.ID)
			allPass(t, r, 2)
			t.Logf("local model %s used MCP get_alert and returned the incident ID (%d ms, %d tokens)", model, r.DurationMS, r.InputTokens+r.OutputTokens)
		})
	}
}
