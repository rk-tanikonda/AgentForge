package api

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"agentforge/internal/core"
	"agentforge/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type requesterKey struct{}
type projectInput struct {
	Project string `json:"project" jsonschema:"AgentForge project ID"`
}
type startInput struct {
	Project  string `json:"project"`
	Scenario string `json:"scenario"`
}
type runInput struct {
	Project string `json:"project"`
	Run     string `json:"run"`
}

func (a *App) mcpScope(ctx context.Context, project, role string) (scope, error) {
	u, _ := ctx.Value(requesterKey{}).(core.User)
	t := scope{user: u}
	a.DB.Read(func(s store.State) {
		t.project = s.Projects[project]
		t.workspace = s.Workspaces[t.project.Workspace]
		t.role = t.workspace.Members[u.ID]
	})
	if t.role == "" || !allowedRole(t.role, role) {
		return scope{}, errors.New("project is unavailable to this token")
	}
	return t, nil
}

func (a *App) platformMCP() http.Handler {
	s := mcp.NewServer(&mcp.Implementation{Name: "agentforge", Version: "0.1.0"}, nil)
	mcp.AddTool(s, &mcp.Tool{Name: "list_suites", Description: "List the authorized project's saved evaluation suites."},
		func(ctx context.Context, _ *mcp.CallToolRequest, in projectInput) (*mcp.CallToolResult, map[string]any, error) {
			t, err := a.mcpScope(ctx, in.Project, "viewer")
			if err != nil {
				return nil, nil, err
			}
			value := []core.Suite{}
			a.DB.Read(func(s store.State) {
				for _, suite := range s.Suites {
					if suite.Project == t.project.ID {
						value = append(value, suite)
					}
				}
			})
			return nil, map[string]any{"suites": value}, nil
		})
	mcp.AddTool(s, &mcp.Tool{Name: "start_sandbox_run", Description: "Start a built-in simulator exercise using only local read-only fixtures."},
		func(ctx context.Context, _ *mcp.CallToolRequest, in startInput) (*mcp.CallToolResult, map[string]any, error) {
			t, err := a.mcpScope(ctx, in.Project, "editor")
			if err != nil {
				return nil, nil, err
			}
			if !slices.ContainsFunc(core.BuiltInScenarios(), func(s core.Scenario) bool { return s.ID == in.Scenario }) {
				return nil, nil, errors.New("choose a built-in sandbox scenario")
			}
			run, _, err := a.admit(t, core.Config{ScenarioID: in.Scenario, Provider: "simulator", Retries: 1}, "")
			if err != nil {
				return nil, nil, err
			}
			return nil, map[string]any{"id": run.ID, "status": run.Status}, nil
		})
	mcp.AddTool(s, &mcp.Tool{Name: "get_evaluation", Description: "Read the assertion results of an authorized run."},
		func(ctx context.Context, _ *mcp.CallToolRequest, in runInput) (*mcp.CallToolResult, map[string]any, error) {
			t, err := a.mcpScope(ctx, in.Project, "viewer")
			if err != nil {
				return nil, nil, err
			}
			run, ok := a.fetchRun(t, in.Run)
			if !ok {
				return nil, nil, errors.New("run unavailable")
			}
			return nil, map[string]any{"status": run.Status, "checks": run.Checks}, nil
		})
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return s }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			w.Header().Set("WWW-Authenticate", "Bearer")
			fail(w, problem{401, "An AgentForge bearer token is required"})
			return
		}
		u, ok := a.identity(r)
		if !ok {
			fail(w, problem{401, "An AgentForge bearer token is required"})
			return
		}
		if !a.limit("platform:"+u.ID, 40) {
			fail(w, problem{429, "MCP request limit reached"})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 512*1024)
		handler.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), requesterKey{}, u)))
	})
}
