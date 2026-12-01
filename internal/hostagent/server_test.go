package hostagent

import (
	"bytes"
	"context"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestDirectoryListingTimeoutKeepsSelection(t *testing.T) {
	root := Root{Path: t.TempDir(), Managed: true}
	server := &Server{roots: []Root{root}, directoryBrowses: make(chan struct{}, 1)}
	if err := os.Mkdir(filepath.Join(root.Path, "site"), 0755); err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), DirectoryBrowseTimeout)
		defer cancel()
		unblock := make(chan struct{})
		defer close(unblock)
		started := time.Now()
		got, err := server.browseDirectory(ctx, root, "site", func(fs.FS, string) ([]fs.DirEntry, error) {
			<-unblock
			return nil, nil
		})
		if err != nil || !got.Selectable || got.ListingError == "" || len(got.Names) != 0 {
			t.Fatalf("slow listing should preserve the selection and report an error: %+v (%v)", got, err)
		}
		if elapsed := time.Since(started); elapsed != DirectoryBrowseTimeout {
			t.Errorf("slow listing took %s, want %s", elapsed, DirectoryBrowseTimeout)
		}
		if _, err := server.browseDirectory(t.Context(), root, "site", fs.ReadDir); err != errDirectoryBrowsingBusy {
			t.Errorf("busy listing should keep its worker slot until the read returns, got %v", err)
		}
	})
}

func TestContentDirectories(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	managed := filepath.Join(dir, "managed")
	external := filepath.Join(dir, "external")
	archive := filepath.Join(external, "archive")
	bin := filepath.Join(dir, "bin")
	for _, path := range []string{managed, archive, bin} {
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(managed, filepath.Join(external, "escape")); err != nil {
		t.Fatal(err)
	}
	composeFile := filepath.Join(dir, "compose.yml")
	if err := os.WriteFile(composeFile, []byte("services: {}\n"), 0600); err != nil {
		t.Fatal(err)
	}
	failOnce := filepath.Join(dir, "fail-once")
	calls := filepath.Join(dir, "docker-calls")
	docker := []byte("#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$AGENT_TEST_CALLS\"\n" +
		"if [ -e \"$AGENT_TEST_FAIL_ONCE\" ]; then rm \"$AGENT_TEST_FAIL_ONCE\"; exit 1; fi\n")
	if err := os.WriteFile(filepath.Join(bin, "docker"), docker, 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("AGENT_TEST_CALLS", calls)
	t.Setenv("AGENT_TEST_FAIL_ONCE", failOnce)

	cfg := Config{
		ComposeFiles:  []string{composeFile},
		Project:       "test",
		StateDir:      filepath.Join(dir, "state"),
		ContentRoot:   managed,
		ExternalRoots: []string{external},
	}
	server, err := NewServer(cfg)
	if err != nil {
		t.Fatal(err)
	}
	handler := server.Handler()
	prepare := func(request SiteDirectory) *httptest.ResponseRecorder {
		data, err := json.Marshal(request)
		if err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/site-directory", bytes.NewReader(data)))
		return response
	}

	response := prepare(SiteDirectory{Site: "example.test"})
	if response.Code != http.StatusOK || strings.TrimSpace(response.Body.String()) != "\"/srv/sites/example.test\"" {
		t.Fatalf("prepare managed site: %d %s", response.Code, response.Body.String())
	}
	if info, err := os.Stat(filepath.Join(managed, "example.test")); err != nil || !info.IsDir() {
		t.Fatalf("managed directory was not created: %v", err)
	}
	if _, err := os.Stat(calls); !os.IsNotExist(err) {
		t.Fatalf("managed directory unexpectedly invoked Docker: %v", err)
	}

	for _, path := range []string{"../managed", "escape"} {
		response := prepare(SiteDirectory{Site: "example.test", Selection: &Selection{Root: external, Path: path}})
		if response.Code != http.StatusBadRequest {
			t.Errorf("prepare %q: got HTTP %d, want bad request", path, response.Code)
		}
	}

	priorOverride, err := os.ReadFile(server.overridePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(failOnce, nil, 0600); err != nil {
		t.Fatal(err)
	}
	request := SiteDirectory{Site: "external.test", Selection: &Selection{Root: external, Path: "archive"}}
	response = prepare(request)
	if response.Code != http.StatusBadGateway {
		t.Fatalf("failed mount: got HTTP %d, want bad gateway: %s", response.Code, response.Body.String())
	}
	restored, err := os.ReadFile(server.overridePath)
	if err != nil || !bytes.Equal(priorOverride, restored) {
		t.Fatalf("previous Compose override was not restored: %v", err)
	}
	invocations, err := os.ReadFile(calls)
	if err != nil || bytes.Count(invocations, []byte(" --no-deps ")) != 2 {
		t.Fatalf("expected apply and recovery Docker calls, got %q (%v)", invocations, err)
	}

	response = prepare(request)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "/srv/site-mounts/") {
		t.Fatalf("retry external mount: %d %s", response.Code, response.Body.String())
	}
	restarted, err := NewServer(cfg)
	if err != nil {
		t.Fatal(err)
	}
	volumes := restarted.override.Services["caddy"].Volumes
	if len(volumes) != 2 || volumes[0].Target != ManagedSiteRoot || volumes[1] != bindMount(archive, volumes[1].Target) {
		t.Fatalf("unexpected Compose mounts after agent restart: %+v", volumes)
	}
	if err := os.Remove(archive); err != nil {
		t.Fatal(err)
	}
	if err := restarted.addMount(t.Context(), volumes[1]); err == nil {
		t.Fatal("existing external mount with a missing source was accepted")
	}
	restoredInfo, err := os.Stat(restarted.overridePath)
	if err != nil || restoredInfo.Mode().Perm() != fs.FileMode(0600) {
		t.Fatalf("override permissions: got %+v (%v)", restoredInfo, err)
	}
}
