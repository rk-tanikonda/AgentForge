package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/mail"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"agentforge/internal/store"
	"golang.org/x/crypto/bcrypt"
)

func digest(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

func rawSession(r *http.Request) string {
	if value := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "); strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") && len(value) == 64 {
		return value
	}
	cookie, err := r.Cookie("forge_session")
	if err != nil || len(cookie.Value) != 64 {
		return ""
	}
	return cookie.Value
}

func (a *App) identity(r *http.Request) (core.User, bool) {
	token := rawSession(r)
	var u core.User
	if token != "" {
		a.DB.Read(func(s store.State) {
			session := s.Sessions[digest(token)]
			if session.Expires.After(time.Now()) {
				u = s.Users[session.User]
			}
		})
	}
	return u, u.ID != ""
}

func newToken() (string, error) {
	b := make([]byte, 32)
	_, err := rand.Read(b)
	return hex.EncodeToString(b), err
}

func openSession(s *store.State, user string, hours int) (string, error) {
	for key, session := range s.Sessions {
		if session.Expires.Before(time.Now()) {
			delete(s.Sessions, key)
		}
	}
	value, err := newToken()
	if err != nil {
		return "", err
	}
	s.Sessions[digest(value)] = store.Session{User: user, Expires: time.Now().Add(time.Duration(hours) * time.Hour)}
	return value, nil
}

func (a *App) cookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: "forge_session", Value: value, Path: "/", MaxAge: age, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: a.SecureCookie})
}

func (a *App) createAccount(w http.ResponseWriter, email, password string, demo bool) {
	u := core.User{ID: core.ID(), Email: email}
	if !demo {
		hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			fail(w, err)
			return
		}
		u.Password = string(hash)
	}
	name, project, quota, hours := "Personal workspace", "My first project", 100, 168
	if demo {
		name, project, quota, hours = "Sandbox workspace", "Checkout reliability", 25, 24
	}
	workspace := core.Workspace{ID: core.ID(), Name: name, Members: map[string]string{u.ID: "owner"}, DailyLimit: quota, Demo: demo}
	var value string
	err := a.DB.Update(func(s *store.State) error {
		for _, existing := range s.Users {
			if existing.Email == email {
				return problem{409, "This email is already registered"}
			}
		}
		s.Users[u.ID] = u
		s.Workspaces[workspace.ID] = workspace
		seed(s, workspace.ID, project)
		audit(s, workspace.ID, u.ID, "workspace.created", workspace.ID)
		var err error
		value, err = openSession(s, u.ID, hours)
		return err
	})
	if err != nil {
		fail(w, err)
		return
	}
	a.cookie(w, value, hours*3600)
	write(w, 201, map[string]string{"workspace": workspace.ID})
}

func (a *App) demo(w http.ResponseWriter, r *http.Request) {
	if !a.Demo {
		fail(w, missing)
		return
	}
	if !a.limit("demo:"+remote(r), 12) {
		fail(w, problem{429, "Demo session limit reached"})
		return
	}
	a.createAccount(w, "sandbox-"+core.ID()+"@demo.invalid", "", true)
}

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (a *App) signUp(w http.ResponseWriter, r *http.Request) {
	if !a.Signup {
		fail(w, problem{403, "Account registration is disabled"})
		return
	}
	if !a.limit("signup:"+remote(r), 8) {
		fail(w, problem{429, "Try again in one minute"})
		return
	}
	var req credentials
	if !decode(w, r, &req) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	parsed, err := mail.ParseAddress(email)
	if err != nil || parsed.Address != email || len(email) > 254 || strings.HasSuffix(email, ".invalid") || len(req.Password) < 12 || len(req.Password) > 72 {
		fail(w, problem{400, "Enter a valid email and a password between 12 and 72 bytes"})
		return
	}
	a.createAccount(w, email, req.Password, false)
}

var dummyHash = []byte("$2a$10$6vA4OW1iBQCwVnLMXSwoJO2PhEUE.CK7M1pdgHgRKzWplJMJJIblK")

func (a *App) signIn(w http.ResponseWriter, r *http.Request) {
	if !a.limit("login:"+remote(r), 12) {
		fail(w, problem{429, "Try again in one minute"})
		return
	}
	var req credentials
	if !decode(w, r, &req) {
		return
	}
	var u core.User
	a.DB.Read(func(s store.State) {
		for _, v := range s.Users {
			if v.Email == strings.ToLower(strings.TrimSpace(req.Email)) {
				u = v
				break
			}
		}
	})
	hash := dummyHash
	if u.Password != "" {
		hash = []byte(u.Password)
	}
	if err := bcrypt.CompareHashAndPassword(hash, []byte(req.Password)); err != nil || u.Password == "" {
		fail(w, problem{401, "Invalid email or password"})
		return
	}
	var value string
	err := a.DB.Update(func(s *store.State) error {
		var err error
		value, err = openSession(s, u.ID, 168)
		return err
	})
	if err != nil {
		fail(w, err)
		return
	}
	a.cookie(w, value, 168*3600)
	write(w, 200, map[string]string{"id": u.ID})
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) {
	if value := rawSession(r); value != "" {
		if err := a.DB.Update(func(s *store.State) error { delete(s.Sessions, digest(value)); return nil }); err != nil {
			fail(w, err)
			return
		}
	}
	a.cookie(w, "", -1)
	w.WriteHeader(204)
}

func (a *App) session(w http.ResponseWriter, r *http.Request) {
	u, ok := a.identity(r)
	if !ok {
		fail(w, problem{401, "Sign in to continue"})
		return
	}
	u.Password = ""
	type option struct {
		core.Workspace
		Role     string         `json:"role"`
		Projects []core.Project `json:"projects"`
	}
	workspaces := []option{}
	a.DB.Read(func(s store.State) {
		for _, workspace := range s.Workspaces {
			if role := workspace.Members[u.ID]; role != "" {
				workspace.Members = nil
				p := []core.Project{}
				for _, project := range s.Projects {
					if project.Workspace == workspace.ID {
						p = append(p, project)
					}
				}
				slices.SortFunc(p, func(a, b core.Project) int { return strings.Compare(a.Name, b.Name) })
				workspaces = append(workspaces, option{workspace, role, p})
			}
		}
	})
	slices.SortFunc(workspaces, func(a, b option) int { return strings.Compare(a.Name, b.Name) })
	write(w, 200, map[string]any{"user": u, "workspaces": workspaces})
}

func (a *App) token(w http.ResponseWriter, r *http.Request) {
	u, ok := a.identity(r)
	if !ok {
		fail(w, problem{401, "Sign in to continue"})
		return
	}
	if !a.limit("token:"+u.ID, 8) {
		fail(w, problem{429, "Token creation limit reached"})
		return
	}
	var value string
	err := a.DB.Update(func(s *store.State) error {
		var err error
		value, err = openSession(s, u.ID, 24)
		return err
	})
	if err != nil {
		fail(w, err)
		return
	}
	write(w, 201, map[string]string{"token": value, "expiresIn": "24 hours"})
}
