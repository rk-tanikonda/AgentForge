package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/gateway"
	"agentforge/internal/models"
	"agentforge/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type toolEntry struct {
	Server core.Server `json:"server"`
	Tool   *mcp.Tool   `json:"tool"`
}

type snapshot struct {
	Key       string          `json:"key"`
	Result    json.RawMessage `json:"result"`
	Error     string          `json:"error,omitempty"`
	Transient bool            `json:"transient,omitempty"`
}

func (x *execution) connect(ctx context.Context) error {
	cfg := x.run.Config
	var servers []core.Server
	var previous core.Run
	x.engine.DB.Read(func(s store.State) {
		for _, id := range cfg.ServerIDs {
			if srv, ok := s.Servers[id]; ok && srv.Project == cfg.Project {
				servers = append(servers, srv)
			}
		}
		previous = s.Runs[cfg.ReplayOf]
	})
	if cfg.ReplayOf != "" {
		if previous.Workspace != x.run.Workspace || previous.Config.Project != cfg.Project {
			return errors.New("recorded run unavailable")
		}
		x.record("replay", "Recorded MCP responses", "", 0, map[string]string{"sourceRun": previous.ID})
		for _, event := range previous.Events {
			switch event.Kind {
			case "catalog":
				var archived map[string]toolEntry
				if json.Unmarshal(event.Data, &archived) == nil {
					for alias, entry := range archived {
						for _, registered := range servers {
							if entry.Server.ID == registered.ID {
								entry.Server = registered
								x.tools[alias] = entry
								break
							}
						}
					}
				}
			case "snapshot":
				var snap snapshot
				if json.Unmarshal(event.Data, &snap) == nil && snap.Key != "" {
					x.snapshots[snap.Key] = append(x.snapshots[snap.Key], snap)
				}
			}
		}
		return nil
	}
	fixtureGateway := x.engine.Gateway
	if testCase, ok := core.FindLabCase(cfg.Scenario.FixtureID); ok {
		fixtureGateway.Fixture = &testCase.Fixture
	}
	for idx, srv := range servers {
		session, err := fixtureGateway.Connect(ctx, srv)
		if err == nil {
			var catalog gateway.Catalog
			catalog, err = gateway.Discover(ctx, session)
			if err == nil {
				x.sessions[srv.ID] = session
				x.connectionHealth(srv.ID, "healthy")
				for _, tool := range catalog.Tools {
					alias := tool.Name
					if srv.Transport != "sandbox" {
						alias = fmt.Sprintf("s%d_%s", idx+1, alias)
					}
					if len(alias) > 64 || strings.ContainsAny(alias, " .:/") {
						continue
					}
					x.tools[alias] = toolEntry{Server: srv, Tool: tool}
				}
				x.record("connection", "MCP session established", "", 0, map[string]any{"name": srv.Name, "protocol": catalog.Protocol})
				continue
			}
			_ = session.Close()
		}
		if ctx.Err() == nil {
			x.connectionHealth(srv.ID, "offline")
		}
		x.record("tool_error", "MCP server unavailable", "", 0, map[string]string{"server": srv.Name, "error": err.Error()})
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	return nil
}

func (x *execution) connectionHealth(id, status string) {
	if err := x.engine.DB.Update(func(s *store.State) error {
		srv, ok := s.Servers[id]
		if ok {
			srv.Health, srv.CheckedAt = status, time.Now().UTC()
			s.Servers[id] = srv
		}
		return nil
	}); err != nil {
		x.storeErr = err
	}
}

// Dispatch uses the same catalog the provider can see. Retaining unadvertised
// entries would let a guessed tool name bypass the advertised tool limit.
func (x *execution) selectModelTools() []models.Tool {
	var available []models.Tool
	authorized := make(map[string]toolEntry)
	for _, alias := range slices.Sorted(maps.Keys(x.tools)) {
		entry := x.tools[alias]
		if x.allowed(alias, entry) {
			authorized[alias] = entry
			available = append(available, models.Tool{Name: alias, Description: entry.Tool.Description, Schema: entry.Tool.InputSchema})
		}
		if len(available) >= 32 {
			break
		}
	}
	x.tools = authorized
	return available
}

func (x *execution) recordCatalog() {
	// Save catalogs independently so one large schema cannot omit all replay metadata.
	for _, alias := range slices.Sorted(maps.Keys(x.tools)) {
		entry := x.tools[alias]
		entry.Server.Secret = ""
		x.record("catalog", "MCP tool schema", entry.Tool.Name, 0, map[string]toolEntry{alias: entry})
	}
}

func (x *execution) allowed(alias string, entry toolEntry) bool {
	tool := entry.Tool.Name
	cfg := x.run.Config
	return gateway.ReadAllowed(entry.Server, tool) &&
		!slices.Contains(cfg.DeniedTools, alias) && !slices.Contains(cfg.DeniedTools, tool) &&
		(len(cfg.AllowedTools) == 0 || slices.Contains(cfg.AllowedTools, alias) || slices.Contains(cfg.AllowedTools, tool))
}

func (x *execution) toolStep(ctx context.Context, call models.Call) (string, bool) {
	entry, ok := x.tools[call.Name]
	if !ok || !x.allowed(call.Name, entry) {
		x.record("policy_denied", "Blocked by read-only policy", call.Name, 0, map[string]string{"decision": "denied"})
		if err := x.engine.DB.Update(func(s *store.State) error {
			s.Audit = append(s.Audit, core.Audit{Workspace: x.run.Workspace, Actor: x.run.User, Action: "tool.denied", Target: call.Name, At: time.Now().UTC()})
			return nil
		}); err != nil {
			x.storeErr = err
		}
		return "Tool denied by AgentForge policy. Continue with authorized evidence.", true
	}
	name := entry.Tool.Name
	x.record("policy_allowed", "Read-only access allowed", name, 0, map[string]string{"server": entry.Server.Name})
	if call.Invalid {
		x.record("tool_error", "Tool arguments are invalid", name, 0, nil)
		return "Invalid tool arguments", true
	}
	if x.streak[call.Name] >= 3 {
		x.record("circuit_open", "Tool circuit is open", name, 0, nil)
		return "Tool unavailable: circuit open", true
	}
	if call.Input == nil {
		call.Input = map[string]any{}
	}
	for attempt := 0; attempt <= x.run.Config.Retries; attempt++ {
		value, err := x.attempt(ctx, entry, call.Input, attempt)
		if err == nil {
			x.streak[call.Name] = 0
			return string(core.Redact(value)), false
		}
		x.streak[call.Name]++
		var temporary transientError
		if ctx.Err() != nil || attempt == x.run.Config.Retries || !errors.As(err, &temporary) {
			return core.RedactText(err.Error()), true
		}
		delay := x.chaos.backoff(name, attempt)
		x.record("retry", "Retry scheduled", name, 0, map[string]any{"delayMs": delay.Milliseconds(), "attempt": attempt + 2})
		if !wait(ctx, delay) {
			return ctx.Err().Error(), true
		}
	}
	return "Tool retry budget exhausted", true
}

func (x *execution) attempt(ctx context.Context, entry toolEntry, args map[string]any, attempt int) (any, error) {
	name := entry.Tool.Name
	x.record("tool_request", "MCP tool request", name, 0, map[string]any{"server": entry.Server.Name, "serverId": entry.Server.ID, "arguments": args, "attempt": attempt + 1})
	start := time.Now()
	result, err := x.inject(ctx, name, "before", nil)
	if err == nil {
		result, err = x.invoke(ctx, entry, args)
	}
	if err == nil {
		result, err = x.inject(ctx, name, "after", result)
	}
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		x.record("tool_error", "MCP tool failed", name, elapsed, map[string]string{"error": err.Error()})
		return nil, err
	}
	x.record("tool_response", "MCP tool response", name, elapsed, result)
	return result, nil
}

func (x *execution) invoke(ctx context.Context, entry toolEntry, args map[string]any) (any, error) {
	encoded, _ := json.Marshal(args)
	key := snapshotKey(entry.Server.ID, entry.Tool.Name, encoded)
	if x.run.Config.ReplayOf != "" {
		snaps := x.snapshots[key]
		if len(snaps) == 0 {
			return nil, errors.New("no recorded response matches this tool and arguments")
		}
		x.snapshots[key] = snaps[1:]
		x.record("snapshot", "Recorded tool snapshot", entry.Tool.Name, 0, snaps[0])
		if snaps[0].Error != "" {
			if snaps[0].Transient {
				return nil, transientError{snaps[0].Error}
			}
			return nil, errors.New(snaps[0].Error)
		}
		return snaps[0].Result, nil
	}
	callCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	res, err := gateway.Invoke(callCtx, x.sessions[entry.Server.ID], entry.Tool, args)
	snap := snapshot{Key: key, Result: core.Redact(res)}
	if err != nil {
		snap.Error = err.Error()
		if errors.Is(callCtx.Err(), context.DeadlineExceeded) && ctx.Err() == nil {
			snap.Transient = true
			err = transientError{"MCP tool deadline exceeded"}
			snap.Error = err.Error()
		}
	}
	x.record("snapshot", "Captured tool snapshot", entry.Tool.Name, 0, snap)
	return res, err
}
