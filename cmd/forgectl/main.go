package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"time"

	"agentforge/internal/core"
)

type client struct {
	url, project, token string
	http                *http.Client
}

func (c client) call(ctx context.Context, method, path string, body, output any) error {
	var data []byte
	if body != nil {
		var err error
		data, err = json.Marshal(body)
		if err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, c.url+"/api/projects/"+c.project+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		var problem struct{ Error string }
		_ = json.NewDecoder(io.LimitReader(resp.Body, 32768)).Decode(&problem)
		return fmt.Errorf("AgentForge returned HTTP %d: %s", resp.StatusCode, problem.Error)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(output)
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		var gate thresholdFailure
		if errors.As(err, &gate) {
			os.Exit(2)
		}
		os.Exit(1)
	}
}

type thresholdFailure struct{ message string }

func (e thresholdFailure) Error() string { return e.message }

func run() error {
	scenario := flag.String("scenario", "incident", "built-in or saved scenario ID")
	file := flag.String("file", "", "path to a scenario JSON file")
	suite := flag.String("suite", "", "saved suite ID")
	provider := flag.String("provider", "simulator", "model provider")
	model := flag.String("model", "", "model name")
	threshold := flag.Float64("threshold", 1, "minimum fraction of passing assertions (0–1)")
	timeout := flag.Duration("wait", 5*time.Minute, "maximum time to wait for all cases")
	flag.Parse()
	if *threshold < 0 || *threshold > 1 || *threshold != *threshold || (*suite != "" && *file != "") {
		return errors.New("provide a valid pass threshold and at most one suite or file")
	}
	c := client{url: strings.TrimRight(os.Getenv("FORGE_URL"), "/"), project: os.Getenv("FORGE_PROJECT"), token: os.Getenv("FORGE_TOKEN"),
		http: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if c.url == "" {
		c.url = "http://127.0.0.1:8080"
	}
	if c.project == "" || c.token == "" {
		return errors.New("set FORGE_PROJECT and FORGE_TOKEN from AgentForge Settings")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, *timeout)
	defer cancel()
	cfg := core.Config{ScenarioID: *scenario, Provider: *provider, Model: *model, Retries: 1}
	cases := []core.Config{cfg}
	if *file != "" {
		data, err := os.ReadFile(*file)
		if err != nil {
			return err
		}
		if err = json.Unmarshal(data, &cfg.Scenario); err != nil {
			return err
		}
		cfg.ScenarioID = ""
		cases[0] = cfg
	}
	if *suite != "" {
		var view struct{ Suites []core.Suite }
		if err := c.call(ctx, "GET", "", nil, &view); err != nil {
			return err
		}
		cases = nil
		for _, candidate := range view.Suites {
			if candidate.ID == *suite {
				for _, s := range candidate.Cases {
					cfg.ScenarioID = ""
					cfg.Scenario = s
					cases = append(cases, cfg)
				}
				break
			}
		}
		if len(cases) == 0 {
			return errors.New("suite not found or empty")
		}
	}
	type summary struct {
		Runs      []core.Run `json:"runs"`
		Passed    int        `json:"passed"`
		Total     int        `json:"total"`
		Score     float64    `json:"score"`
		Threshold float64    `json:"threshold"`
		Accepted  bool       `json:"accepted"`
	}
	report := summary{Threshold: *threshold, Accepted: true}
	for _, input := range cases {
		var r core.Run
		if err := c.call(ctx, "POST", "/runs", input, &r); err != nil {
			return err
		}
		for !core.Terminal(r.Status) {
			timer := time.NewTimer(350 * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
			if err := c.call(ctx, "GET", "/runs/"+r.ID, nil, &r); err != nil {
				return err
			}
		}
		report.Runs = append(report.Runs, r)
		if r.Status != "succeeded" {
			report.Accepted = false
		}
		for _, check := range r.Checks {
			report.Total++
			if check.Passed {
				report.Passed++
			}
		}
	}
	if report.Total > 0 {
		report.Score = float64(report.Passed) / float64(report.Total)
	}
	report.Accepted = report.Accepted && report.Score >= report.Threshold
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(report); err != nil {
		return err
	}
	if !report.Accepted {
		return thresholdFailure{"evaluation threshold or run outcome failed"}
	}
	return nil
}
