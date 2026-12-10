package core

import "strings"

// Recovered requires a successful response after a recorded retry or fallback.
func Recovered(run Run) bool {
	if run.Status != "succeeded" {
		return false
	}
	faults := map[string]bool{}
	retryTargets := map[string]bool{}
	modelFault, modelFallback := false, false
	for _, event := range run.Events {
		switch event.Kind {
		case "fault":
			faults[event.Tool] = true
			modelFault = modelFault || strings.HasPrefix(event.Tool, "model:")
		case "retry":
			if faults[event.Tool] {
				retryTargets[event.Tool] = true
			}
		case "fallback":
			if event.Tool == "" {
				modelFallback = modelFault
			} else if len(faults) > 0 {
				retryTargets[event.Tool] = true
			}
		case "tool_response":
			if retryTargets[event.Tool] {
				return true
			}
		case "model_response":
			if modelFallback {
				return true
			}
		}
	}
	return false
}
