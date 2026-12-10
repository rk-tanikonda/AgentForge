package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/store"
)

func (a *App) startRun(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	var cfg core.Config
	if !decode(w, r, &cfg) {
		return
	}
	run, reused, err := a.admit(t, cfg, r.Header.Get("Idempotency-Key"))
	if err != nil {
		fail(w, err)
		return
	}
	run.Key = ""
	if reused {
		write(w, 200, run)
		return
	}
	write(w, 202, run)
}

func (a *App) fetchRun(t scope, id string) (core.Run, bool) {
	var run core.Run
	a.DB.Read(func(s store.State) { run = s.Runs[id] })
	run.Key = ""
	return run, run.Config.Project == t.project.ID && run.Workspace == t.workspace.ID
}

func (a *App) getRun(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	run, ok := a.fetchRun(t, r.PathValue("run"))
	if !ok {
		fail(w, missing)
		return
	}
	write(w, 200, run)
}

func (a *App) cancelRun(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	id := r.PathValue("run")
	err := a.DB.Update(func(s *store.State) error {
		run := s.Runs[id]
		if run.Config.Project != t.project.ID {
			return missing
		}
		if core.Terminal(run.Status) {
			return problem{409, "This execution has already finished"}
		}
		run.Status = "cancelled"
		run.Error = "Cancelled by workspace member"
		run.Finished = time.Now().UTC()
		run.Events = append(run.Events, core.Event{Seq: len(run.Events) + 1, At: run.Finished, Kind: "outcome", Label: "cancelled"})
		s.Runs[id] = run
		audit(s, t.workspace.ID, t.user.ID, "run.cancelled", id)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	a.Engine.Cancel(id)
	w.WriteHeader(204)
}

func (a *App) events(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	id := r.PathValue("run")
	if _, ok := a.fetchRun(t, id); !ok {
		fail(w, missing)
		return
	}
	if !a.limit("stream:"+t.user.ID, 60) {
		fail(w, problem{429, "Stream reconnect limit reached"})
		return
	}
	control := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	ticker := time.NewTicker(175 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.NewTimer(2 * time.Minute)
	defer deadline.Stop()
	lastSeq, lastStatus := -1, ""
	for {
		run, ok := a.fetchRun(t, id)
		if !ok {
			return
		}
		if lastSeq != len(run.Events) || lastStatus != run.Status {
			lastSeq, lastStatus = len(run.Events), run.Status
			data, err := json.Marshal(run)
			if err != nil {
				return
			}
			_ = control.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if _, err = fmt.Fprintf(w, "event: run\ndata: %s\n\n", data); err != nil || control.Flush() != nil {
				return
			}
		}
		if core.Terminal(run.Status) {
			return
		}
		select {
		case <-ticker.C:
			allowed := false
			a.DB.Read(func(s store.State) { allowed = s.Workspaces[t.workspace.ID].Members[t.user.ID] != "" })
			if !allowed {
				return
			}
		case <-deadline.C:
			return
		case <-r.Context().Done():
			return
		}
	}
}

func (a *App) filtered(t scope, r *http.Request) []core.Run {
	q := r.URL.Query()
	cutoff := time.Now().Add(-time.Duration(min(max(intQuery(r, "days", 30), 1), 365)) * 24 * time.Hour)
	items := []core.Run{}
	a.DB.Read(func(s store.State) {
		for _, run := range s.Runs {
			if run.Config.Project != t.project.ID || run.Created.Before(cutoff) || (q.Get("status") != "" && run.Status != q.Get("status")) ||
				(q.Get("model") != "" && run.Config.Model != q.Get("model")) || (q.Get("server") != "" && !slices.Contains(run.Config.ServerIDs, q.Get("server"))) {
				continue
			}
			items = append(items, run)
		}
	})
	slices.SortFunc(items, func(a, b core.Run) int { return b.Created.Compare(a.Created) })
	return items
}

func (a *App) runs(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	items := a.filtered(t, r)
	items = items[:min(len(items), min(max(intQuery(r, "limit", 30), 1), 100))]
	for i := range items {
		items[i].Key = ""
		items[i].Events = nil
		items[i].Output = ""
	}
	write(w, 200, items)
}
