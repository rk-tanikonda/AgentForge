package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"

	"agentforge/internal/core"
	"agentforge/internal/engine"
)

func main() {
	model := flag.String("ollama", "", "use an installed Ollama model")
	fallback := flag.String("fallback", "", "secondary Ollama model for the provider failure case")
	caseID := flag.String("case", "", "run one case ID")
	listCases := flag.Bool("cases", false, "write the browser case pack as JSON")
	flag.Parse()
	if *listCases {
		writeJSON(core.LabCases())
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	type caseResult struct {
		ID    string   `json:"id"`
		Level string   `json:"level"`
		Run   core.Run `json:"run"`
	}
	options := engine.LabOptions{}
	if *model != "" {
		options = engine.LabOptions{Provider: "ollama", Model: *model, FallbackModel: *fallback}
	}
	results := []caseResult{}
	for _, c := range core.LabCases() {
		if *caseID != "" && c.Scenario.ID != *caseID {
			continue
		}
		run, err := engine.RunLab(ctx, c.Scenario.ID, options, nil)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		results = append(results, caseResult{c.Scenario.ID, c.Level, run})
		passed := 0
		for _, check := range run.Checks {
			if check.Passed {
				passed++
			}
		}
		fmt.Fprintf(os.Stderr, "%s: %s, %d/%d checks\n", c.Scenario.ID, run.Status, passed, len(run.Checks))
	}
	if len(results) == 0 {
		fmt.Fprintln(os.Stderr, "no matching case")
		os.Exit(1)
	}
	writeJSON(results)
}

func writeJSON(value any) {
	out := json.NewEncoder(os.Stdout)
	out.SetIndent("", "  ")
	if err := out.Encode(value); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
