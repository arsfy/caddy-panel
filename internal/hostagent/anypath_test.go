package hostagent

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAllowAnyPath(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	deploy := filepath.Join(dir, "deploy") // stands in for /opt/caddy-panel
	site := filepath.Join(dir, "home", "web", "site")
	home := filepath.Join(dir, "home", "user")
	bin := filepath.Join(dir, "bin")
	for _, p := range []string{deploy, site, filepath.Join(home, ".ssh"), filepath.Join(dir, "managed"), bin} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	composeFile := filepath.Join(deploy, "docker-compose.yml")
	if err := os.WriteFile(composeFile, []byte("services: {}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "docker"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	cfg := Config{
		ComposeFiles: []string{composeFile},
		Project:      "test",
		StateDir:     filepath.Join(dir, "state"),
		ContentRoot:  filepath.Join(dir, "managed"),
	}
	if s, err := NewServer(cfg); err != nil {
		t.Fatal(err)
	} else if len(s.roots) != 1 {
		t.Fatalf("host root must be opt-in, roots = %+v", s.roots)
	}
	cfg.AllowAnyPath = true
	server, err := NewServer(cfg)
	if err != nil {
		t.Fatal(err)
	}
	handler := server.Handler()
	rel := func(p string) string { return strings.TrimPrefix(p, "/") }

	list := func(p string) Directories {
		t.Helper()
		rec := httptest.NewRecorder()
		q := url.Values{"root": {"/"}, "path": {p}}
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/directories?"+q.Encode(), nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("list %q: %d %s", p, rec.Code, rec.Body)
		}
		var d Directories
		_ = json.Unmarshal(rec.Body.Bytes(), &d)
		return d
	}
	prepare := func(p string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(SiteDirectory{Site: "example.com", Selection: &Selection{Root: "/", Path: p}})
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/site-directory", bytes.NewReader(body)))
		return rec
	}

	if d := list("."); d.Selectable || d.Reason == "" {
		t.Fatalf("host root itself must not be selectable: %+v", d)
	}
	if d := list(rel(site)); !d.Selectable {
		t.Fatalf("plain directory should be selectable: %+v", d)
	}
	if rec := prepare(rel(site)); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), externalSiteRoot) {
		t.Fatalf("mount %s: %d %s", site, rec.Code, rec.Body)
	}

	for _, denied := range []string{
		".",                              // host root
		"etc",                            // system directory
		rel(deploy),                      // panel install dir (secrets)
		rel(dir),                         // parent of the install and state dirs
		rel(home),                        // contains .ssh
		rel(filepath.Join(home, ".ssh")), // credential directory
	} {
		if rec := prepare(denied); rec.Code == http.StatusOK {
			t.Fatalf("%q should be refused, got %s", denied, rec.Body)
		}
	}
}
