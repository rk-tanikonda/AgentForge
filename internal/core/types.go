package core

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"strings"
	"time"
)

type User struct {
	ID       string `json:"id"`
	Email    string `json:"email"`
	Password string `json:"passwordHash,omitempty"`
}

type Workspace struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Members    map[string]string `json:"members"`
	DailyLimit int               `json:"dailyLimit"`
	Demo       bool              `json:"demo"`
}

type Project struct {
	ID        string `json:"id"`
	Workspace string `json:"workspace"`
	Name      string `json:"name"`
}

type Server struct {
	ID               string    `json:"id"`
	Project          string    `json:"project"`
	Name             string    `json:"name"`
	Transport        string    `json:"transport"`
	Endpoint         string    `json:"endpoint"`
	Secret           string    `json:"secret,omitempty"`
	TrustedReadTools []string  `json:"trustedReadTools,omitempty"`
	Health           string    `json:"health,omitempty"`
	CheckedAt        time.Time `json:"checkedAt,omitempty"`
}

type Fault struct {
	Target      string  `json:"target"`
	Kind        string  `json:"kind"`
	Phase       string  `json:"phase"`
	Probability float64 `json:"probability"`
	Limit       int     `json:"limit"`
	DelayMS     int     `json:"delayMs,omitempty"`
}

type Assertion struct {
	Kind  string `json:"kind"`
	Value string `json:"value"`
}

type Scenario struct {
	FixtureID   string      `json:"fixtureId,omitempty"`
	ID          string      `json:"id"`
	Project     string      `json:"project,omitempty"`
	Name        string      `json:"name"`
	Description string      `json:"description"`
	Task        string      `json:"task"`
	Seed        int64       `json:"seed"`
	Playbook    string      `json:"playbook"`
	Faults      []Fault     `json:"faults"`
	Assertions  []Assertion `json:"assertions"`
}

type Suite struct {
	ID      string     `json:"id"`
	Project string     `json:"project"`
	Name    string     `json:"name"`
	Cases   []Scenario `json:"cases"`
}

type Config struct {
	Project                      string   `json:"project"`
	ScenarioID                   string   `json:"scenarioId,omitempty"`
	Scenario                     Scenario `json:"scenario"`
	Task                         string   `json:"task"`
	System                       string   `json:"system,omitempty"`
	Provider                     string   `json:"provider"`
	Model                        string   `json:"model"`
	FallbackProvider             string   `json:"fallbackProvider,omitempty"`
	FallbackModel                string   `json:"fallbackModel,omitempty"`
	TimeoutSeconds               int      `json:"timeoutSeconds"`
	MaxIterations                int      `json:"maxIterations"`
	MaxTokens                    int      `json:"maxTokens"`
	Retries                      int      `json:"retries"`
	ServerIDs                    []string `json:"serverIds"`
	AllowedTools                 []string `json:"allowedTools,omitempty"`
	DeniedTools                  []string `json:"deniedTools,omitempty"`
	ReplayOf                     string   `json:"replayOf,omitempty"`
	EstimatedUSDPerMillionInput  float64  `json:"estimatedUsdPerMillionInput,omitempty"`
	EstimatedUSDPerMillionOutput float64  `json:"estimatedUsdPerMillionOutput,omitempty"`
}

type Event struct {
	Seq       int             `json:"seq"`
	At        time.Time       `json:"at"`
	Kind      string          `json:"kind"`
	Label     string          `json:"label"`
	Tool      string          `json:"tool,omitempty"`
	LatencyMS int64           `json:"latencyMs,omitempty"`
	Data      json.RawMessage `json:"data,omitempty"`
}

type Check struct {
	Kind   string `json:"kind"`
	Value  string `json:"value"`
	Passed bool   `json:"passed"`
	Detail string `json:"detail"`
}

type Run struct {
	ID           string    `json:"id"`
	Workspace    string    `json:"workspace"`
	User         string    `json:"user"`
	Key          string    `json:"key,omitempty"`
	Status       string    `json:"status"`
	Config       Config    `json:"config"`
	Created      time.Time `json:"created"`
	Finished     time.Time `json:"finished,omitempty"`
	DurationMS   int64     `json:"durationMs"`
	InputTokens  int       `json:"inputTokens"`
	OutputTokens int       `json:"outputTokens"`
	CostUSD      *float64  `json:"costUsd,omitempty"`
	ModelVersion string    `json:"modelVersion,omitempty"`
	Events       []Event   `json:"events"`
	Checks       []Check   `json:"checks"`
	Output       string    `json:"output,omitempty"`
	Error        string    `json:"error,omitempty"`
}

type Audit struct {
	Workspace string    `json:"workspace"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	At        time.Time `json:"at"`
}

func ID() string {
	b := make([]byte, 18)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func Terminal(status string) bool {
	return status == "succeeded" || status == "failed" || status == "cancelled"
}

var secretText = regexp.MustCompile(`(?i)(bearer\s+[a-z0-9._~+/=-]+|\b(?:sk|ghp|xoxb|xoxp)[-_][a-z0-9_-]{8,})`)

func RedactText(value string) string {
	return secretText.ReplaceAllString(value, "[REDACTED]")
}

func Redact(value any) json.RawMessage {
	data, err := json.Marshal(value)
	if err != nil || len(data) > 128*1024 {
		return json.RawMessage(`{"omitted":"payload exceeds trace limits or is not serializable"}`)
	}
	var decoded any
	if json.Unmarshal(data, &decoded) != nil {
		return json.RawMessage("null")
	}
	data, _ = json.Marshal(sanitize(decoded))
	return data
}

func sanitize(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		for key, item := range typed {
			lower := strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(key))
			if lower == "authorization" || lower == "cookie" || lower == "setcookie" ||
				strings.Contains(lower, "password") || strings.Contains(lower, "apikey") ||
				strings.Contains(lower, "secret") || lower == "token" || lower == "accesstoken" ||
				lower == "refreshtoken" || lower == "sessiontoken" {
				typed[key] = "[REDACTED]"
			} else {
				typed[key] = sanitize(item)
			}
		}
	case []any:
		for index, item := range typed {
			typed[index] = sanitize(item)
		}
	case string:
		// Text MCP content can itself contain serialized JSON.
		if trimmed := strings.TrimSpace(typed); strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
			var inner any
			if json.Unmarshal([]byte(trimmed), &inner) == nil {
				converted, _ := json.Marshal(sanitize(inner))
				return string(converted)
			}
		}
		return RedactText(typed)
	}
	return value
}
