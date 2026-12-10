package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/engine"
	"agentforge/internal/gateway"
	"agentforge/internal/models"
	"agentforge/internal/store"
)

type App struct {
	DB           *store.Store
	Engine       *engine.Engine
	Gateway      gateway.Gateway
	Demo         bool
	Signup       bool
	SecureCookie bool
	limiter      sync.Mutex
	limits       map[string]window
	inflight     chan struct{}
}

type window struct {
	until time.Time
	count int
}
type problem struct {
	status  int
	message string
}

func (p problem) Error() string { return p.message }

var missing = problem{404, "Resource not found"}
var forbidden = problem{403, "Your workspace role does not permit this action"}

func (a *App) Handler(static http.Handler) http.Handler {
	a.limits = map[string]window{}
	a.inflight = make(chan struct{}, 8)
	m := http.NewServeMux()
	m.Handle("/", static)
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { write(w, 200, map[string]string{"status": "ok"}) })
	m.HandleFunc("GET /metrics", a.metrics)
	m.HandleFunc("POST /api/demo", a.demo)
	m.HandleFunc("POST /api/signup", a.signUp)
	m.HandleFunc("POST /api/login", a.signIn)
	m.HandleFunc("POST /api/logout", a.logout)
	m.HandleFunc("GET /api/session", a.session)
	m.HandleFunc("POST /api/token", a.token)
	m.HandleFunc("POST /api/workspaces", a.createWorkspace)
	m.HandleFunc("PATCH /api/workspaces/{workspace}", a.updateWorkspace)
	m.HandleFunc("GET /api/workspaces/{workspace}/audit", a.auditLog)
	m.HandleFunc("POST /api/workspaces/{workspace}/projects", a.createProject)
	m.HandleFunc("GET /api/projects/{project}", a.project)
	m.HandleFunc("POST /api/projects/{project}/servers", a.addServer)
	m.HandleFunc("DELETE /api/projects/{project}/servers/{server}", a.removeServer)
	m.HandleFunc("POST /api/projects/{project}/servers/{server}/discover", a.discover)
	m.HandleFunc("POST /api/projects/{project}/servers/{server}/invoke", a.invoke)
	m.HandleFunc("POST /api/projects/{project}/scenarios", a.addScenario)
	m.HandleFunc("POST /api/projects/{project}/suites", a.addSuite)
	m.HandleFunc("GET /api/projects/{project}/runs", a.runs)
	m.HandleFunc("POST /api/projects/{project}/runs", a.startRun)
	m.HandleFunc("GET /api/projects/{project}/runs/{run}", a.getRun)
	m.HandleFunc("GET /api/projects/{project}/runs/{run}/events", a.events)
	m.HandleFunc("POST /api/projects/{project}/runs/{run}/cancel", a.cancelRun)
	m.HandleFunc("GET /api/projects/{project}/usage", a.usage)
	m.HandleFunc("GET /api/projects/{project}/experiments", a.listExperiments)
	m.HandleFunc("POST /api/projects/{project}/experiments", a.startExperiment)
	m.HandleFunc("GET /api/projects/{project}/experiments/{experiment}", a.getExperiment)
	m.Handle("/mcp", a.platformMCP())
	m.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { fail(w, missing) })
	crossOrigin := http.NewCrossOriginProtection()
	guarded := crossOrigin.Handler(m)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := core.ID()
		w.Header().Set("X-Request-ID", id)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		guarded.ServeHTTP(w, r)
		if r.Method != http.MethodGet {
			slog.Info("request", "method", r.Method, "path", r.URL.Path, "request_id", id)
		}
	})
}

func write(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func fail(w http.ResponseWriter, err error) {
	var p problem
	if !errors.As(err, &p) {
		slog.Error("request failed", "error", err)
		p = problem{500, "Request failed. Check the service logs."}
	}
	write(w, p.status, map[string]string{"error": p.message})
}

func decode(w http.ResponseWriter, r *http.Request, dest any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024))
	d.DisallowUnknownFields()
	if err := d.Decode(dest); err != nil || d.Decode(new(any)) != io.EOF {
		fail(w, problem{400, "Invalid JSON body or unsupported fields"})
		return false
	}
	return true
}
func requireName(name string) bool { return strings.TrimSpace(name) != "" && len(name) <= 100 }
func (a *App) limit(key string, cap int) bool {
	now := time.Now()
	a.limiter.Lock()
	defer a.limiter.Unlock()
	if len(a.limits) > 2048 {
		for k, v := range a.limits {
			if now.After(v.until) {
				delete(a.limits, k)
			}
		}
		if len(a.limits) > 2048 {
			return false
		}
	}
	v := a.limits[key]
	if now.After(v.until) {
		v = window{until: now.Add(time.Minute)}
	}
	if v.count >= cap {
		return false
	}
	v.count++
	a.limits[key] = v
	return true
}

func remote(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (a *App) metrics(w http.ResponseWriter, r *http.Request) {
	ip := net.ParseIP(remote(r))
	if ip == nil || !ip.IsLoopback() {
		fail(w, missing)
		return
	}
	counts := map[string]int{}
	a.DB.Read(func(s store.State) {
		for _, run := range s.Runs {
			counts[run.Status]++
		}
	})
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	fmt.Fprintln(w, "# TYPE agentforge_runs gauge")
	for _, status := range []string{"queued", "running", "succeeded", "failed", "cancelled"} {
		fmt.Fprintf(w, "agentforge_runs{status=%q} %d\n", status, counts[status])
	}
}

func intQuery(r *http.Request, key string, fallback int) int {
	value, err := strconv.Atoi(r.URL.Query().Get(key))
	if err != nil {
		return fallback
	}
	return value
}

func requestContext(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), 15*time.Second)
}

func (a *App) acquireMCPRequest(w http.ResponseWriter) (func(), bool) {
	select {
	case a.inflight <- struct{}{}:
		return func() { <-a.inflight }, true
	default:
		fail(w, problem{429, "MCP gateway is busy"})
		return nil, false
	}
}

func liveProviders() map[string]bool {
	return map[string]bool{"simulator": true, "ollama": models.Available("ollama"), "openai": models.Available("openai"), "anthropic": models.Available("anthropic")}
}
