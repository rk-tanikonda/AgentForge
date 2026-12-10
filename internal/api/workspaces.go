package api

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/gateway"
	"agentforge/internal/store"
)

func audit(s *store.State, workspace, actor, action, target string) {
	s.Audit = append(s.Audit, core.Audit{Workspace: workspace, Actor: actor, Action: action, Target: target, At: time.Now().UTC()})
}

func seed(s *store.State, workspace, name string) core.Project {
	p := core.Project{ID: core.ID(), Workspace: workspace, Name: name}
	s.Projects[p.ID] = p
	for _, fixture := range gateway.Fixtures {
		server := core.Server{ID: core.ID(), Project: p.ID, Name: fixture, Transport: "sandbox", Endpoint: fixture}
		s.Servers[server.ID] = server
	}
	return p
}

type scope struct {
	user      core.User
	workspace core.Workspace
	project   core.Project
	role      string
}

func (a *App) scope(w http.ResponseWriter, r *http.Request, role string) (scope, bool) {
	u, ok := a.identity(r)
	if !ok {
		fail(w, problem{401, "Sign in to continue"})
		return scope{}, false
	}
	return a.authorize(w, u, r.PathValue("workspace"), r.PathValue("project"), role)
}

func (a *App) authorize(w http.ResponseWriter, u core.User, workspaceID, projectID, role string) (scope, bool) {
	t := scope{user: u}
	a.DB.Read(func(s store.State) {
		if projectID != "" {
			t.project = s.Projects[projectID]
			workspaceID = t.project.Workspace
		}
		t.workspace = s.Workspaces[workspaceID]
		t.role = t.workspace.Members[u.ID]
	})
	if t.role == "" {
		fail(w, missing)
		return t, false
	}
	if !allowedRole(t.role, role) {
		fail(w, forbidden)
		return t, false
	}
	return t, true
}

func allowedRole(role, minimum string) bool {
	rank := map[string]int{"owner": 3, "editor": 2, "viewer": 1}
	return rank[role] >= rank[minimum]
}

func (a *App) createWorkspace(w http.ResponseWriter, r *http.Request) {
	u, ok := a.identity(r)
	if !ok {
		fail(w, problem{401, "Sign in to continue"})
		return
	}
	if u.Password == "" {
		fail(w, problem{403, "Create an account to add workspaces"})
		return
	}
	var req struct{ Name string }
	if !decode(w, r, &req) {
		return
	}
	if !requireName(req.Name) {
		fail(w, problem{400, "Enter a workspace name"})
		return
	}
	value := core.Workspace{ID: core.ID(), Name: strings.TrimSpace(req.Name), DailyLimit: 100, Members: map[string]string{u.ID: "owner"}}
	err := a.DB.Update(func(s *store.State) error {
		count := 0
		for _, workspace := range s.Workspaces {
			if workspace.Members[u.ID] == "owner" {
				count++
			}
		}
		if count >= 10 {
			return problem{429, "Workspace limit reached"}
		}
		s.Workspaces[value.ID] = value
		seed(s, value.ID, "My first project")
		audit(s, value.ID, u.ID, "workspace.created", value.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	write(w, 201, value)
}

func (a *App) updateWorkspace(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "owner")
	if !ok {
		return
	}
	if t.workspace.Demo {
		fail(w, problem{403, "Workspace settings are read-only in the simulator demo"})
		return
	}
	var req struct {
		Name       string
		DailyLimit int
		Email      string
		Role       string
	}
	if !decode(w, r, &req) {
		return
	}
	if (req.Name != "" && !requireName(req.Name)) || req.DailyLimit < 0 || req.DailyLimit > 500 {
		fail(w, problem{400, "Invalid workspace name or quota"})
		return
	}
	err := a.DB.Update(func(s *store.State) error {
		workspace := s.Workspaces[t.workspace.ID]
		if req.Name != "" {
			workspace.Name = strings.TrimSpace(req.Name)
		}
		if req.DailyLimit > 0 {
			workspace.DailyLimit = req.DailyLimit
		}
		if req.Email != "" {
			var target string
			for _, u := range s.Users {
				if u.Email == strings.ToLower(strings.TrimSpace(req.Email)) && u.Password != "" {
					target = u.ID
					break
				}
			}
			if target == "" {
				return problem{400, "The member must first register for an account"}
			}
			if workspace.Members[target] == "owner" || !slices.Contains([]string{"editor", "viewer", "remove"}, req.Role) {
				return problem{400, "Choose editor, viewer or remove for an existing account"}
			}
			if req.Role == "remove" {
				delete(workspace.Members, target)
			} else {
				workspace.Members[target] = req.Role
			}
			audit(s, workspace.ID, t.user.ID, "member."+req.Role, target)
		}
		s.Workspaces[workspace.ID] = workspace
		audit(s, workspace.ID, t.user.ID, "workspace.updated", workspace.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(204)
}

func (a *App) createProject(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "editor")
	if !ok {
		return
	}
	var req struct{ Name string }
	if !decode(w, r, &req) {
		return
	}
	if !requireName(req.Name) {
		fail(w, problem{400, "Enter a project name"})
		return
	}
	var project core.Project
	err := a.DB.Update(func(s *store.State) error {
		count := 0
		for _, p := range s.Projects {
			if p.Workspace == t.workspace.ID {
				count++
			}
		}
		if count >= 25 {
			return problem{429, "Project limit reached"}
		}
		project = seed(s, t.workspace.ID, strings.TrimSpace(req.Name))
		audit(s, t.workspace.ID, t.user.ID, "project.created", project.ID)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	write(w, 201, project)
}

func (a *App) auditLog(w http.ResponseWriter, r *http.Request) {
	t, ok := a.scope(w, r, "viewer")
	if !ok {
		return
	}
	items := []core.Audit{}
	a.DB.Read(func(s store.State) {
		for i := len(s.Audit) - 1; i >= 0 && len(items) < 200; i-- {
			if s.Audit[i].Workspace == t.workspace.ID {
				items = append(items, s.Audit[i])
			}
		}
	})
	write(w, 200, items)
}
