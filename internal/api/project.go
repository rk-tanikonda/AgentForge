package api

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
)

type projectView struct {
	Project    core.Project    `json:"project"`
	Servers    []core.Server   `json:"servers"`
	Scenarios  []core.Scenario `json:"scenarios"`
	Suites     []core.Suite    `json:"suites"`
	Providers  map[string]bool `json:"providers"`
	Profiles   []string        `json:"profiles"`
	FaultKinds []string        `json:"faultKinds"`
	CheckKinds []string        `json:"checkKinds"`
}

func (a *App) project(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	view := projectView{Project: t.project, Servers: []core.Server{}, Scenarios: core.BuiltInScenarios(), Suites: []core.Suite{}, Providers: liveProviders(),
		Profiles: []string{}, FaultKinds: core.FaultKinds, CheckKinds: core.CheckKinds}
	if t.workspace.Demo {
		view.Providers = map[string]bool{"simulator": true}
	} else {
		for name := range a.Gateway.Commands {
			view.Profiles = append(view.Profiles, name)
		}
		slices.Sort(view.Profiles)
	}
	a.DB.Read(func(s store.State) {
		for _, server := range s.Servers {
			if server.Project == t.project.ID {
				server.Secret = ""
				view.Servers = append(view.Servers, server)
			}
		}
		for _, scenario := range s.Scenarios {
			if scenario.Project == t.project.ID {
				view.Scenarios = append(view.Scenarios, scenario)
			}
		}
		for _, suite := range s.Suites {
			if suite.Project == t.project.ID {
				view.Suites = append(view.Suites, suite)
			}
		}
	})
	slices.SortFunc(view.Servers, func(a, b core.Server) int { return strings.Compare(a.Name, b.Name) })
	write(w, 200, view)
}

func (a *App) addServer(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "owner")
	if !ok {
		return
	}
	var server core.Server
	if !decode(w, r, &server) {
		return
	}
	if !requireName(server.Name) || len(server.Endpoint) > 2048 || len(server.Secret) > 4096 || len(server.TrustedReadTools) > 50 {
		fail(w, problem{400, "Invalid server settings"})
		return
	}
	if t.workspace.Demo && server.Transport != "sandbox" {
		fail(w, problem{403, "External MCP connections require a registered workspace"})
		return
	}
	if server.Secret != "" && server.Transport != "http" {
		fail(w, problem{400, "Bearer credentials apply to HTTP servers"})
		return
	}
	if err := a.Gateway.ValidateServer(server); err != nil {
		fail(w, problem{400, err.Error()})
		return
	}
	value, err := a.Gateway.Seal(server.Secret)
	if err != nil {
		fail(w, problem{400, err.Error()})
		return
	}
	server.ID, server.Project, server.Secret, server.Health, server.CheckedAt = core.ID(), t.project.ID, value, "", time.Time{}
	err = a.DB.Update(func(s *store.State) error {
		count := 0
		for _, existing := range s.Servers {
			if existing.Project == server.Project {
				count++
				if existing.Transport == "sandbox" && existing.Endpoint == server.Endpoint && server.Transport == "sandbox" {
					return problem{409, "This sandbox fixture is already registered"}
				}
			}
		}
		if count >= 20 {
			return problem{429, "Project server limit reached"}
		}
		s.Servers[server.ID] = server
		audit(s, t.workspace.ID, t.user.ID, "server.registered", server.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	server.Secret = ""
	write(w, 201, server)
}

func (a *App) server(w http.ResponseWriter, r *http.Request, minimum string) (core.Server, scope, bool) {
	t, ok := a.scope(w, r, minimum)
	if !ok {
		return core.Server{}, t, false
	}
	var s core.Server
	a.DB.Read(func(state store.State) { s = state.Servers[r.PathValue("server")] })
	if s.Project != t.project.ID {
		fail(w, missing)
		return s, t, false
	}
	return s, t, true
}

func (a *App) removeServer(w http.ResponseWriter, r *http.Request) {
	server, t, ok := a.server(w, r, "owner")
	if !ok {
		return
	}
	err := a.DB.Update(func(s *store.State) error {
		for _, run := range s.Runs {
			if !core.Terminal(run.Status) && slices.Contains(run.Config.ServerIDs, server.ID) {
				return problem{409, "Cancel active runs that use this server first"}
			}
		}
		delete(s.Servers, server.ID)
		audit(s, t.workspace.ID, t.user.ID, "server.removed", server.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(204)
}

func (a *App) discover(w http.ResponseWriter, r *http.Request) {
	server, t, ok := a.server(w, r, "editor")
	if !ok {
		return
	}
	release, ok := a.acquireMCPRequest(w)
	if !ok {
		return
	}
	defer release()
	if !a.limit("mcp:"+t.user.ID, 40) {
		fail(w, problem{429, "MCP request limit reached"})
		return
	}
	ctx, cancel := requestContext(r)
	defer cancel()
	session, err := a.Gateway.Connect(ctx, server)
	var catalog gateway.Catalog
	if err == nil {
		defer session.Close()
		catalog, err = gateway.Discover(ctx, session)
	}
	health := "healthy"
	if err != nil {
		health = "offline"
	}
	if updateErr := a.DB.Update(func(s *store.State) error {
		if current, ok := s.Servers[server.ID]; ok {
			current.Health = health
			current.CheckedAt = time.Now().UTC()
			s.Servers[server.ID] = current
		}
		return nil
	}); updateErr != nil {
		fail(w, updateErr)
		return
	}
	if err != nil {
		fail(w, problem{502, core.RedactText(err.Error())})
		return
	}
	write(w, 200, json.RawMessage(core.Redact(catalog)))
}

func (a *App) invoke(w http.ResponseWriter, r *http.Request) {
	server, t, ok := a.server(w, r, "editor")
	if !ok {
		return
	}
	var req struct {
		Tool      string
		Arguments map[string]any
	}
	if !decode(w, r, &req) {
		return
	}
	if !requireName(req.Tool) {
		fail(w, problem{400, "Select an MCP tool"})
		return
	}
	if !a.limit("mcp:"+t.user.ID, 40) {
		fail(w, problem{429, "MCP request limit reached"})
		return
	}
	action := "tool.invoke"
	allowed := gateway.ReadAllowed(server, req.Tool)
	if !allowed {
		action = "tool.denied"
	}
	if err := a.DB.Update(func(s *store.State) error { audit(s, t.workspace.ID, t.user.ID, action, req.Tool); return nil }); err != nil {
		fail(w, err)
		return
	}
	if !allowed {
		fail(w, problem{403, "Tool is outside the authorized read-only policy"})
		return
	}
	release, ok := a.acquireMCPRequest(w)
	if !ok {
		return
	}
	defer release()
	if req.Arguments == nil {
		req.Arguments = map[string]any{}
	}
	start := time.Now()
	ctx, cancel := requestContext(r)
	defer cancel()
	session, err := a.Gateway.Connect(ctx, server)
	if err != nil {
		fail(w, problem{502, core.RedactText(err.Error())})
		return
	}
	defer session.Close()
	catalog, err := gateway.Discover(ctx, session)
	if err != nil {
		fail(w, problem{502, core.RedactText(err.Error())})
		return
	}
	for _, tool := range catalog.Tools {
		if tool.Name != req.Tool {
			continue
		}
		value, err := gateway.Invoke(ctx, session, tool, req.Arguments)
		if err != nil {
			fail(w, problem{422, core.RedactText(err.Error())})
			return
		}
		write(w, 200, map[string]any{"requestId": w.Header().Get("X-Request-ID"), "latencyMs": time.Since(start).Milliseconds(), "output": json.RawMessage(core.Redact(value))})
		return
	}
	fail(w, missing)
}

func (a *App) addScenario(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	var scenario core.Scenario
	if !decode(w, r, &scenario) {
		return
	}
	if err := core.ValidateScenario(scenario); err != nil {
		fail(w, problem{400, err.Error()})
		return
	}
	scenario.ID, scenario.Project = core.ID(), t.project.ID
	err := a.DB.Update(func(s *store.State) error {
		count := 0
		for _, v := range s.Scenarios {
			if v.Project == t.project.ID {
				count++
			}
		}
		if count >= 50 {
			return problem{429, "Scenario limit reached"}
		}
		s.Scenarios[scenario.ID] = scenario
		audit(s, t.workspace.ID, t.user.ID, "scenario.created", scenario.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	write(w, 201, scenario)
}

func (a *App) addSuite(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	var suite core.Suite
	if !decode(w, r, &suite) {
		return
	}
	if !requireName(suite.Name) || len(suite.Cases) == 0 || len(suite.Cases) > 12 {
		fail(w, problem{400, "A suite needs a name and 1–12 cases"})
		return
	}
	for i, c := range suite.Cases {
		if err := core.ValidateScenario(c); err != nil {
			fail(w, problem{400, err.Error()})
			return
		}
		suite.Cases[i].ID = core.ID()
		suite.Cases[i].Project = t.project.ID
	}
	suite.ID, suite.Project = core.ID(), t.project.ID
	err := a.DB.Update(func(s *store.State) error {
		count := 0
		for _, v := range s.Suites {
			if v.Project == t.project.ID {
				count++
			}
		}
		if count >= 30 {
			return problem{429, "Suite limit reached"}
		}
		s.Suites[suite.ID] = suite
		audit(s, t.workspace.ID, t.user.ID, "suite.created", suite.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	write(w, 201, suite)
}
