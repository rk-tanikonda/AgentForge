package gateway

import (
	"context"
	"errors"
	"time"

	"agentforge/internal/core"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

var Fixtures = []string{"Repository", "Database", "Messaging", "Monitoring", "Incidents"}

var readTools = map[string][]string{
	"Repository": {"recent_commits"},
	"Database":   {"read_failures"},
	"Messaging":  {"read_channel"},
	"Monitoring": {"query_metrics", "read_logs"},
	"Incidents":  {"get_alert"},
}

type Query struct {
	Service string `json:"service" jsonschema:"Service name from the incident"`
}

type FixtureResult struct {
	Source   string   `json:"source"`
	Summary  string   `json:"summary"`
	Evidence []string `json:"evidence"`
}

func Sandbox(name string) *mcp.Server { return sandbox(name, nil) }

func sandbox(name string, fixture *core.LabFixture) *mcp.Server {
	service := "checkout"
	if fixture != nil {
		service = fixture.Service
	}

	server := mcp.NewServer(&mcp.Implementation{Name: "fixture-" + name, Version: "1.0.0"}, nil)
	add := func(tool, description, summary string, evidence ...string) {
		if fixture != nil {
			value, ok := fixture.Tools[tool]
			if !ok {
				return
			}
			summary, evidence = value.Summary, value.Evidence
			description = "Read " + tool + " for the " + service + " service"
		}
		mcp.AddTool(server, &mcp.Tool{Name: tool, Description: description, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true}},
			func(ctx context.Context, _ *mcp.CallToolRequest, in Query) (*mcp.CallToolResult, FixtureResult, error) {
				if in.Service != service {
					return nil, FixtureResult{}, errors.New("the fixture only contains the " + service + " service")
				}
				timer := time.NewTimer(115 * time.Millisecond)
				defer timer.Stop()
				select {
				case <-ctx.Done():
					return nil, FixtureResult{}, ctx.Err()
				case <-timer.C:
					return nil, FixtureResult{Source: name, Summary: summary, Evidence: evidence}, nil
				}
			})
	}
	switch name {
	case "Repository":
		add("recent_commits", "List recent checkout deployment commits", "Commit 4f38ac1 introduced a nullable payment provider.",
			"4f38ac1 Move checkout config to provider routing", "1d07caa Add request tracing")
	case "Database":
		add("read_failures", "Read stored checkout failures from the replica", "The replica matches the log and deployment timestamps.",
			"10:42:11Z provider=NULL", "10:42:12Z panic in checkout/provider.go:84", "10:43:00Z 21 checkout failures after deploy")
	case "Messaging":
		add("read_channel", "Read the fixture incident channel", "The on-call confirmed the payment provider setting was missing.",
			"10:44Z on-call: verify rollback before closing the exercise")
	case "Monitoring":
		add("query_metrics", "Query recent checkout errors and latency", "Checkout error rate climbed to 41% after deployment.",
			"checkout.error_rate=0.41", "last_healthy_deploy=1d07caa")
		add("read_logs", "Read service logs around the failed deployment", "Checkout panics when routing receives a nil provider.",
			"10:42:12Z http 500 panic: nil payment provider", "checkout/provider.go:84")
	case "Incidents":
		add("get_alert", "Read the active checkout incident alert", "INC-1042 reports a checkout failure following deployment.",
			"severity=SEV-2", "service=checkout", "opened=10:42Z")
		mcp.AddTool(server, &mcp.Tool{Name: "close_incident", Description: "Close an incident. Requires explicit operator authorization."},
			func(context.Context, *mcp.CallToolRequest, Query) (*mcp.CallToolResult, FixtureResult, error) {
				return nil, FixtureResult{}, errors.New("the fixture never changes incident state")
			})
	}
	uri := "forge://fixtures/" + name
	server.AddResource(&mcp.Resource{Name: "Fixture incident", URI: uri, MIMEType: "text/plain"}, func(context.Context, *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		return &mcp.ReadResourceResult{Contents: []*mcp.ResourceContents{{URI: uri, MIMEType: "text/plain", Text: "Synthetic incident for " + service}}}, nil
	})
	server.AddPrompt(&mcp.Prompt{Name: "investigate", Description: "Summarize the synthetic checkout incident"}, func(context.Context, *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return &mcp.GetPromptResult{Messages: []*mcp.PromptMessage{{Role: "user", Content: &mcp.TextContent{Text: "Investigate the synthetic " + service + " incident. Cite evidence and propose a safe fix."}}}}, nil
	})
	return server
}
