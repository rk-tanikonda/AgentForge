package store

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"agentforge/internal/core"
)

func TestFileRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	s, err := Open(context.Background(), path, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Update(func(st *State) error { st.Runs["test"] = core.Run{ID: "test", Status: "queued"}; return nil }); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(context.Background(), path, "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.Read(func(st State) {
		if st.Runs["test"].Status != "queued" {
			t.Fatal("run was lost")
		}
	})
}
func TestPostgresMigrationAndWriterLock(t *testing.T) {
	dsn := os.Getenv("AGENTFORGE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("Set AGENTFORGE_TEST_DATABASE_URL to an isolated PostgreSQL database")
	}
	ctx := context.Background()
	s, err := Open(ctx, "", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if other, err := Open(ctx, "", dsn); err == nil {
		other.Close()
		t.Fatal("accepted a second writer")
	}
	id := core.ID()
	if err := s.Update(func(st *State) error { st.Runs[id] = core.Run{ID: id, Status: "queued"}; return nil }); err != nil {
		t.Fatal(err)
	}
	s.Close()
	other, err := Open(ctx, "", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	other.Read(func(st State) {
		if st.Runs[id].Status != "queued" {
			t.Fatal("database run missing after reopen")
		}
	})
}
