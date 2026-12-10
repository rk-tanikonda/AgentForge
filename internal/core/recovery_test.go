package core

import "testing"

func TestRecoveredRequiresResponseAfterAction(t *testing.T) {
	events := []Event{
		{Kind: "fault", Tool: "query_metrics"},
		{Kind: "retry", Tool: "query_metrics"},
		{Kind: "tool_error", Tool: "query_metrics"},
		{Kind: "fallback", Tool: "read_failures"},
	}
	run := Run{Status: "succeeded", Events: events}
	if Recovered(run) {
		t.Fatal("retry and fallback alone do not establish recovery")
	}
	run.Events = append(run.Events, Event{Kind: "tool_response", Tool: "read_failures"})
	if !Recovered(run) {
		t.Fatal("successful fallback response should count")
	}
	run.Status = "cancelled"
	if Recovered(run) {
		t.Fatal("a cancelled run should not count as recovered")
	}
}
