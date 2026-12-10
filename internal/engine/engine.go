package engine

import (
	"context"
	"errors"
	"sync"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
)

type Engine struct {
	DB      *store.Store
	Gateway gateway.Gateway
	mu      sync.Mutex
	active  map[string]context.CancelFunc
	wg      sync.WaitGroup
}

func (e *Engine) Start(ctx context.Context, workers int) error {
	e.active = map[string]context.CancelFunc{}
	if err := e.DB.Update(func(s *store.State) error {
		for id, r := range s.Runs {
			if r.Status == "running" {
				r.Status = "failed"
				r.Error = "Execution interrupted by server restart"
				r.Finished = time.Now().UTC()
				r.Events = append(r.Events, core.Event{Seq: len(r.Events) + 1, Kind: "outcome", Label: r.Error, At: r.Finished})
				s.Runs[id] = r
			}
		}
		return nil
	}); err != nil {
		return err
	}
	for range workers {
		e.wg.Go(func() {
			ticker := time.NewTicker(125 * time.Millisecond)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					e.process(ctx)
				}
			}
		})
	}
	return nil
}

func (e *Engine) Wait() { e.wg.Wait() }

func (e *Engine) Cancel(id string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if cancel := e.active[id]; cancel != nil {
		cancel()
	}
}

func (e *Engine) process(ctx context.Context) {
	var run core.Run
	e.DB.Read(func(s store.State) {
		for _, r := range s.Runs {
			if r.Status == "queued" && (run.ID == "" || r.Created.Before(run.Created)) {
				run = r
			}
		}
	})
	if run.ID == "" {
		return
	}

	e.mu.Lock()
	claimed := false
	err := e.DB.Update(func(s *store.State) error {
		r := s.Runs[run.ID]
		if r.Status != "queued" {
			return errors.New("already claimed")
		}
		r.Status = "running"
		s.Runs[r.ID] = r
		claimed = true
		return nil
	})
	if err != nil || !claimed {
		e.mu.Unlock()
		return
	}
	job, cancel := context.WithTimeout(ctx, time.Duration(run.Config.TimeoutSeconds)*time.Second)
	e.active[run.ID] = cancel
	e.mu.Unlock()
	defer func() {
		cancel()
		e.mu.Lock()
		delete(e.active, run.ID)
		e.mu.Unlock()
	}()

	e.executeRun(job, run, nil, true)
}
