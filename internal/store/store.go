package store

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"agentforge/internal/core"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type Session struct {
	User    string
	Expires time.Time
}

type State struct {
	Users       map[string]core.User
	Sessions    map[string]Session
	Workspaces  map[string]core.Workspace
	Projects    map[string]core.Project
	Servers     map[string]core.Server
	Scenarios   map[string]core.Scenario
	Suites      map[string]core.Suite
	Runs        map[string]core.Run
	Experiments map[string]core.Experiment
	Audit       []core.Audit
}

type Store struct {
	mu    sync.Mutex
	state State
	path  string
	db    *sql.DB
	lock  *sql.Conn
}

//go:embed migrations/001_state.sql
var migration string

// NewMemory creates isolated state for a fixture execution.
func NewMemory() *Store {
	init, _ := decode(nil)
	return &Store{state: init}
}

func Open(ctx context.Context, path, dsn string) (*Store, error) {
	s := &Store{path: path}
	var data []byte
	var err error
	if dsn != "" {
		s.db, err = sql.Open("pgx", dsn)
		if err != nil {
			return nil, err
		}
		// A session advisory lock deliberately enforces single-replica operation.
		s.db.SetMaxOpenConns(2)
		conn, err := s.db.Conn(ctx)
		if err != nil {
			s.db.Close()
			return nil, err
		}
		var acquired bool
		err = conn.QueryRowContext(ctx, "SELECT pg_try_advisory_lock(319651702)").Scan(&acquired)
		if err != nil || !acquired {
			conn.Close()
			s.db.Close()
			return nil, fmt.Errorf("database writer lock unavailable (%v)", err)
		}
		// Hold this connection until the database closes. Use it for every write
		// so a lost lock connection cannot silently allow a second writer.
		s.lock = conn
		if _, err = conn.ExecContext(ctx, migration); err == nil {
			err = conn.QueryRowContext(ctx, "SELECT payload FROM agentforge_state").Scan(&data)
		}
	} else {
		if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return nil, err
		}
		data, err = os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			err = nil
		}
	}
	if err == nil {
		s.state, err = decode(data)
	}
	if err != nil {
		s.Close()
		return nil, err
	}
	return s, nil
}

func decode(data []byte) (State, error) {
	s := State{
		Users: map[string]core.User{}, Sessions: map[string]Session{}, Workspaces: map[string]core.Workspace{},
		Projects: map[string]core.Project{}, Servers: map[string]core.Server{}, Scenarios: map[string]core.Scenario{},
		Suites: map[string]core.Suite{}, Runs: map[string]core.Run{}, Experiments: map[string]core.Experiment{},
	}
	if len(data) == 0 {
		return s, nil
	}
	err := json.Unmarshal(data, &s)
	return s, err
}

func (s *Store) Read(read func(State)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	read(s.state)
}

func (s *Store) Update(update func(*State) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := json.Marshal(s.state)
	if err != nil {
		return err
	}
	next, err := decode(data)
	if err != nil {
		return err
	}
	if err = update(&next); err != nil {
		return err
	}
	data, err = json.Marshal(next)
	if err != nil {
		return err
	}
	if s.db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, err = s.lock.ExecContext(ctx, "UPDATE agentforge_state SET payload = $1::jsonb WHERE singleton", string(data))
	} else if s.path != "" {
		err = writeFile(s.path, data)
	}
	if err == nil {
		s.state = next
	}
	return err
}

func writeFile(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".agentforge-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (s *Store) Close() {
	if s.lock != nil {
		s.lock.Close()
	}
	if s.db != nil {
		s.db.Close()
	}
}
