package panel

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"caddy-panel/internal/builder"
	"caddy-panel/internal/db/gen/query"
	"caddy-panel/internal/supervisor"
)

func TestDeleteBinary(t *testing.T) {
	svc, _, _, cleanup := setupTestPanel(t)
	defer cleanup()
	ctx := context.Background()

	// Real supervisor over a Unix socket (short path: macOS limits socket paths to ~104 bytes).
	sockDir, err := os.MkdirTemp("/tmp", "sv")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(sockDir)
	binDir := t.TempDir()
	mgr := supervisor.NewManager(supervisor.ManagerConfig{BinariesDir: binDir})
	srv := supervisor.NewServer(mgr, filepath.Join(sockDir, "s.sock"))
	if err := srv.Start(); err != nil {
		t.Fatal(err)
	}
	defer srv.Shutdown(ctx)

	// Fake builder recording artifact deletions.
	var mu sync.Mutex
	var deleted []string
	bsrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/v1/artifacts/") {
			mu.Lock()
			deleted = append(deleted, strings.TrimPrefix(r.URL.Path, "/v1/artifacts/"))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer bsrv.Close()

	svc.cfg.Supervisor = supervisor.NewClient(filepath.Join(sockDir, "s.sock"))
	svc.cfg.Builder = builder.NewClient(bsrv.URL)

	mkBin := func(id string, active bool) {
		t.Helper()
		_, err := svc.db.CaddyBinary.Create().Set(
			query.CaddyBinary.BinaryId.Set(id),
			query.CaddyBinary.CaddyVersion.Set("v2.11.4"),
			query.CaddyBinary.RequestedVersion.Set("v2.11.4"),
			query.CaddyBinary.PluginsJson.Set("[]"),
			query.CaddyBinary.ModulesJson.Set("[]"),
			query.CaddyBinary.Sha256.Set("abc"),
			query.CaddyBinary.SizeBytes.Set(4096),
			query.CaddyBinary.StoragePath.Set(filepath.Join(binDir, id, "caddy")),
			query.CaddyBinary.Source.Set("xcaddy"),
			query.CaddyBinary.IsActive.Set(active),
		).Do(ctx)
		if err != nil {
			t.Fatal(err)
		}
	}
	mkBin("build-old", false)
	mkBin("build-current", true)
	if err := os.MkdirAll(filepath.Join(binDir, "build-old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "build-old", "caddy"), []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}

	expectCode := func(id, code string) {
		t.Helper()
		_, err := svc.DeleteBinary(ctx, id, "admin", "127.0.0.1")
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Code != code {
			t.Fatalf("delete %s: expected %s, got %v", id, code, err)
		}
	}
	expectCode("base-default", "BINARY_PROTECTED")
	expectCode("build-current", "BINARY_ACTIVE")
	expectCode("does-not-exist", "NOT_FOUND")

	// Busy operation lock blocks deletion.
	release, _ := svc.cfg.OpLock.TryAcquire("publish", "admin", "")
	expectCode("build-old", "OPERATION_LOCKED")
	release()

	res, err := svc.DeleteBinary(ctx, "build-old", "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("delete build-old: %v", err)
	}
	if !res.RemovedStaged || !res.RemovedBuild || res.FreedBytes != 4096 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(binDir, "build-old")); !os.IsNotExist(err) {
		t.Fatalf("staged binary should be removed, stat err = %v", err)
	}
	mu.Lock()
	if len(deleted) != 1 || deleted[0] != "build-old" {
		t.Fatalf("builder artifact deletions = %v", deleted)
	}
	mu.Unlock()

	bins, err := svc.ListBinaries(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range bins {
		if b.BinaryId == "build-old" {
			t.Fatal("registry row should be deleted")
		}
	}
	expectCode("build-old", "NOT_FOUND")

	logs, err := svc.ListAuditLogs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, l := range logs {
		if l.Action == "binary.delete" && l.Target == "build-old" && l.Status == "success" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected binary.delete success audit entry")
	}
}
