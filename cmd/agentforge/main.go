package main

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path"
	"runtime"
	"strings"
	"syscall"
	"time"

	"agentforge/internal/api"
	"agentforge/internal/engine"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
	"agentforge/internal/telemetry"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if len(os.Args) == 3 && os.Args[1] == "sandbox-stdio" {
		if err := gateway.Sandbox(os.Args[2]).Run(ctx, &mcp.StdioTransport{}); err != nil && !errors.Is(err, context.Canceled) {
			slog.Error("MCP fixture failed", "error", err)
			os.Exit(1)
		}
		return
	}

	startup, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	shutTraces, err := telemetry.Start(startup)
	if err != nil {
		slog.Error("trace exporter unavailable", "error", err)
		os.Exit(1)
	}
	defer func() {
		t, end := context.WithTimeout(context.Background(), 3*time.Second)
		defer end()
		if err := shutTraces(t); err != nil {
			slog.Error("trace exporter shutdown failed", "error", err)
		}
	}()
	db, err := store.Open(startup, env("AGENTFORGE_DATA", "data/state.json"), os.Getenv("DATABASE_URL"))
	if err != nil {
		slog.Error("storage unavailable", "error", err)
		os.Exit(1)
	}
	defer db.Close()
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		slog.Info("storage initialized")
		return
	}
	g := gateway.Gateway{Key: os.Getenv("AGENTFORGE_SECRET_KEY")}
	for _, host := range strings.Split(os.Getenv("AGENTFORGE_MCP_HOSTS"), ",") {
		if host := strings.ToLower(strings.TrimSpace(host)); host != "" {
			g.Hosts = append(g.Hosts, host)
		}
	}
	if raw := os.Getenv("AGENTFORGE_STDIO_PROFILES"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &g.Commands); err != nil {
			slog.Error("invalid stdio profile configuration")
			os.Exit(1)
		}
	}
	e := &engine.Engine{DB: db, Gateway: g}
	if err := e.Start(ctx, min(runtime.NumCPU(), 4)); err != nil {
		slog.Error("worker initialization failed", "error", err)
		os.Exit(1)
	}
	app := &api.App{DB: db, Engine: e, Gateway: g, Demo: env("AGENTFORGE_DEMO", "true") == "true", Signup: env("AGENTFORGE_SIGNUP", "true") == "true",
		SecureCookie: env("AGENTFORGE_SECURE_COOKIE", "false") == "true"}
	server := &http.Server{Addr: env("AGENTFORGE_ADDR", "127.0.0.1:8080"), Handler: app.Handler(static(os.DirFS(env("AGENTFORGE_WEB", "web/out")))),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	errCh := make(chan error, 1)
	go func() { slog.Info("AgentForge listening", "address", server.Addr); errCh <- server.ListenAndServe() }()
	select {
	case <-ctx.Done():
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			slog.Error("HTTP server failed", "error", err)
		}
		stop()
	}
	shutdown, done := context.WithTimeout(context.Background(), 10*time.Second)
	defer done()
	_ = server.Shutdown(shutdown)
	e.Wait()
}

func static(root fs.FS) http.Handler {
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		if info, err := fs.Stat(root, name); err != nil || info.IsDir() {
			candidate := name + ".html"
			if _, err := fs.Stat(root, candidate); err == nil {
				data, err := fs.ReadFile(root, candidate)
				if err != nil {
					http.Error(w, "Page unavailable", 500)
					return
				}
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				_, _ = w.Write(data)
				return
			}
			http.NotFound(w, r)
			return
		}
		files.ServeHTTP(w, r)
	})
}
