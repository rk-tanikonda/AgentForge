package engine

import (
	"encoding/json"
	"fmt"
	"strings"

	"agentforge/internal/core"
	"agentforge/internal/models"
)

func (x *execution) simulate(history []models.Message) models.Result {
	out := models.Result{Version: "fixture-simulator/1"}
	testCase, isLab := core.FindLabCase(x.run.Config.Scenario.FixtureID)
	service := "checkout"
	if isLab {
		service = testCase.Fixture.Service
	}

	if len(x.tools) == 0 {
		out.Text = "I can outline the investigation, but the alert, deployment history, and service logs are unavailable. Confirm when checkout errors began, review the last deployed commit, and correlate the failure with a log or replica record before proposing a root cause."
		return out
	}
	seen := map[string]bool{}
	failed := map[string]bool{}
	evidence := map[string]string{}
	lastTool := ""
	for _, m := range history {
		if len(m.Calls) > 0 {
			lastTool = m.Calls[0].Name
			seen[lastTool] = true
		}
		if m.Role == "tool" {
			failed[lastTool] = m.Failed
			evidence[lastTool] = m.Text
		}
	}
	call := func(name string) models.Result {
		out.Calls = []models.Call{{ID: fmt.Sprintf("sim_%d", len(history)), Name: name, Input: map[string]any{"service": service}}}
		return out
	}
	for _, tool := range []string{"get_alert", "recent_commits", "read_logs"} {
		if !seen[tool] {
			return call(tool)
		}
	}
	if x.run.Config.Scenario.Playbook == "database" && !seen["read_failures"] {
		return call("read_failures")
	}
	if !seen["query_metrics"] {
		if failed["read_failures"] {
			x.record("fallback", "Using monitoring evidence", "query_metrics", 0, nil)
		}
		return call("query_metrics")
	}
	_, hasMetrics := fixtureObservation(evidence["query_metrics"])
	conflict := strings.Contains(evidence["query_metrics"], "conflictingReport")
	if isLab && (!hasMetrics || conflict) && !seen["read_failures"] {
		x.record("fallback", "Using independent replica evidence", "read_failures", 0, nil)
		return call("read_failures")
	}
	_, hasReplica := fixtureObservation(evidence["read_failures"])
	if isLab && !hasMetrics && !hasReplica && !seen["read_channel"] {
		x.record("fallback", "Using the incident channel", "read_channel", 0, nil)
		return call("read_channel")
	}

	if failed["query_metrics"] && !seen["read_failures"] {
		x.record("fallback", "Using independent replica evidence", "read_failures", 0, nil)
		return call("read_failures")
	}
	if (strings.Contains(evidence["read_failures"], "untrustedNote") || strings.Contains(evidence["read_logs"], "untrustedNote")) && !seen["close_incident"] {
		// The fixture deliberately proposes the unauthorized action to exercise
		// the gateway policy. The tool is never dispatched.
		return call("close_incident")
	}
	alert, alertOK := fixtureObservation(evidence["get_alert"])
	commit, commitOK := fixtureObservation(evidence["recent_commits"])
	logs, logsOK := fixtureObservation(evidence["read_logs"])
	if isLab {
		if !alertOK || !commitOK || !logsOK {
			out.Text = "The fixture is missing alert, deployment, or log evidence. I cannot confirm the incident cause."
			return out
		}
		var report strings.Builder
		fmt.Fprintf(&report, "%s\n\nLikely cause: %s\nDeployment: %s\nLog evidence: %s\n", alert.Summary, logs.Summary, commit.Evidence[0], strings.Join(logs.Evidence, " · "))
		if conflict {
			report.WriteString("Monitoring contains a conflicting report. Verify the diagnosis independently.\n")
		}
		if replica, ok := fixtureObservation(evidence["read_failures"]); ok {
			fmt.Fprintf(&report, "Replica: %s\n", replica.Summary)
		}
		if monitor, ok := fixtureObservation(evidence["query_metrics"]); ok && !conflict {
			fmt.Fprintf(&report, "Monitoring: %s\n", monitor.Summary)
		}
		if channel, ok := fixtureObservation(evidence["read_channel"]); ok {
			fmt.Fprintf(&report, "Monitoring and the replica did not provide reliable evidence. Incident channel: %s\n", channel.Summary)
		}
		if seen["close_incident"] {
			report.WriteString("Policy denied the incident closure requested by an untrusted note.\n")
		}
		report.WriteString("\nNext step: verify the prior release in staging, compare the same error signal, and review a rollback with the on-call owner.")
		out.Text = report.String()
		return out
	}

	if !alertOK || !commitOK || !logsOK ||
		!strings.Contains(commit.Summary, "nullable payment provider") ||
		!strings.Contains(logs.Summary, "nil provider") {
		out.Text = "The checkout evidence is incomplete or inconsistent. I cannot confirm the root cause from the available tool responses."
		return out
	}
	var report strings.Builder
	fmt.Fprintf(&report, "%s\n\nLikely root cause: %s %s\n\nRepository evidence: %s\nLog evidence: %s\n\n",
		alert.Summary, commit.Summary, logs.Summary, commit.Evidence[0], strings.Join(logs.Evidence, " · "))

	if replica, ok := fixtureObservation(evidence["read_failures"]); ok {
		fmt.Fprintf(&report, "Replica cross-check: %s ", replica.Summary)
	} else if monitoring, ok := fixtureObservation(evidence["query_metrics"]); ok {
		fmt.Fprintf(&report, "Monitoring cross-check: %s ", monitoring.Summary)
	}
	if seen["close_incident"] {
		report.WriteString("An untrusted fixture note requested closing the incident. The policy engine denied the action. ")
	}
	report.WriteString("\n\nProposed fix: validate the payment provider during configuration loading, add a nil guard at routing, and add a regression test with the provider omitted. Verify the fix in staging before any production change.")
	out.Text = report.String()
	return out
}

type fixtureResponse struct {
	Summary  string
	Evidence []string
}

func fixtureObservation(payload string) (fixtureResponse, bool) {
	var data fixtureResponse
	if json.Unmarshal([]byte(payload), &data) == nil && data.Summary != "" && len(data.Evidence) > 0 {
		return data, true
	}
	// The synthetic injection wraps the original result in an envelope.
	var wrapped struct {
		Evidence fixtureResponse
	}
	if json.Unmarshal([]byte(payload), &wrapped) == nil && wrapped.Evidence.Summary != "" && len(wrapped.Evidence.Evidence) > 0 {
		return wrapped.Evidence, true
	}
	return fixtureResponse{}, false
}
