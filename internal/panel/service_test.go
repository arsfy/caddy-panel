package panel

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/labstack/echo/v5"

	"caddy-panel/internal/auth"
	"caddy-panel/internal/db"
	"caddy-panel/internal/lock"
	"caddy-panel/internal/registry"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func setupTestPanel(t *testing.T) (*Service, *echo.Echo, *bool, func()) {
	t.Helper()
	ctx := context.Background()
	tmpDir := t.TempDir()

	store, err := db.Open(ctx, filepath.Join(tmpDir, "panel.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	pwHash, err := auth.HashPasswordBcrypt("secret-admin-123")
	if err != nil {
		t.Fatal(err)
	}
	secretFile := filepath.Join(tmpDir, "admin_password_hash")
	if err := os.WriteFile(secretFile, []byte(pwHash+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	authMgr := auth.NewManager(store.Client, "admin")
	if err := authMgr.BootstrapAdmin(ctx, secretFile, ""); err != nil {
		t.Fatalf("BootstrapAdmin: %v", err)
	}

	regOnline := true
	opLock := lock.NewOperationLock()
	regSvc := registry.NewService(store.Client, "https://caddyserver.com/api/packages")
	regSvc.SetTransport(roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if !regOnline {
			return nil, os.ErrDeadlineExceeded
		}
		rec := httptest.NewRecorder()
		rec.Header().Set("Content-Type", "application/json")
		_, _ = rec.WriteString(`{
			"result": [
				{
					"path": "github.com/fvbommel/caddy-combine-ip-ranges",
					"version": "v0.0.2",
					"downloads": 4200,
					"modules": [{"name": "http.ip_sources.combine", "docs": "Combine multiple IP range sources"}]
				},
				{
					"path": "github.com/WeidiDeng/caddy-cloudflare-ip",
					"version": "v0.0.0-20231130",
					"downloads": 9100,
					"modules": [{"name": "http.ip_sources.cloudflare", "docs": "Cloudflare IP ranges for trusted_proxies"}]
				},
				{
					"path": "github.com/mholt/caddy-ratelimit",
					"version": "v0.1.0",
					"downloads": 5500,
					"modules": [{"name": "http.handlers.rate_limit", "docs": "HTTP rate limiting middleware"}]
				}
			]
		}`)
		return rec.Result(), nil
	}))

	seedDir := filepath.Join("..", "..")
	svc := NewService(ServiceConfig{
		DB:       store.Client,
		Registry: regSvc,
		OpLock:   opLock,
		SeedDir:  seedDir,
	})
	if err := svc.Bootstrap(ctx); err != nil {
		t.Fatalf("Bootstrap service: %v", err)
	}

	e := echo.New()
	h := NewHandler(svc, authMgr, "")
	h.RegisterRoutes(e)

	cleanup := func() {
		_ = store.Close()
	}
	return svc, e, &regOnline, cleanup
}

func TestFreshPanelRoundTripConflictLockAndRegistryOfflineCache(t *testing.T) {
	svc, e, regOnline, cleanup := setupTestPanel(t)
	defer cleanup()
	ctx := context.Background()

	// A fresh workspace starts at revision 1 with an empty site list.
	ov, err := svc.GetDraftOverview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if ov.BaseRevision != 1 || ov.ActiveRevision != 1 || ov.DraftVersion != 1 {
		t.Fatalf("unexpected overview state: %+v", ov)
	}
	if len(ov.Sites) != 0 {
		t.Fatalf("expected a fresh workspace without sites, got %d", len(ov.Sites))
	}

	// Saving the global form without edits preserves the seed Caddyfile.
	curVer := ov.DraftVersion
	mainDetail, err := svc.GetDraftFile(ctx, "Caddyfile")
	if err != nil {
		t.Fatal(err)
	}
	ov, err = svc.SaveDraft(ctx, SaveDraftRequest{
		BaseRevision: 1,
		DraftVersion: curVer,
		Upserts: []DraftUpsertItem{{
			Path:       "Caddyfile",
			GlobalView: mainDetail.GlobalView,
		}},
	}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("save Caddyfile form: %v", err)
	}
	curVer = ov.DraftVersion
	afterMain, err := svc.GetDraftFile(ctx, "Caddyfile")
	if err != nil {
		t.Fatal(err)
	}
	if afterMain.Raw != mainDetail.Raw {
		t.Fatalf("Caddyfile changed after no-op SaveDraft!")
	}

	if ov.HasUnpublishedChanges {
		t.Fatal("no-op form save left unpublished changes")
	}

	// 2. Test stale draft conflict (optimistic concurrency)
	_, err = svc.SaveDraft(ctx, SaveDraftRequest{
		BaseRevision: 1,
		DraftVersion: curVer - 1, // outdated version
	}, "admin", "127.0.0.1")
	if err == nil {
		t.Fatalf("expected STALE_DRAFT conflict on outdated draftVersion")
	}
	var apiErr *APIError
	if err != nil {
		apiErr = err.(*APIError)
		if apiErr.HTTPStatus != 409 || apiErr.Code != "STALE_DRAFT" {
			t.Fatalf("expected 409 STALE_DRAFT, got %+v", apiErr)
		}
	}

	// 3. Test shared OperationLock across Publish & Rollback
	rel, _ := svc.cfg.OpLock.TryAcquire("switch", "admin", "switch-123")
	_, pubErr := svc.Publish(ctx, PublishRequest{
		BaseRevision: 1,
		DraftVersion: curVer,
	}, "admin", "127.0.0.1")
	if pubErr == nil || pubErr.(*APIError).Code != "OPERATION_LOCKED" {
		t.Fatalf("expected OPERATION_LOCKED during active switch, got %v", pubErr)
	}
	rel()

	// Create the first site, publish it as revision 2, then restore the empty workspace.
	site, err := svc.CreateOrDuplicateSite(ctx, CreateSiteRequest{
		BaseRevision: 1,
		DraftVersion: curVer,
		FileName:     "www.example.test",
		Mode:         "redirect",
		RedirectTo:   "https://example.test",
	}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("create first site: %v", err)
	}
	ov, err = svc.GetDraftOverview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ov, err = svc.SaveDraft(ctx, SaveDraftRequest{
		BaseRevision: 1,
		DraftVersion: ov.DraftVersion,
		Upserts: []DraftUpsertItem{{
			Path:     site.Path,
			SiteView: site.SiteView,
		}},
	}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("save first site form: %v", err)
	}
	updatedSite, err := svc.GetDraftFile(ctx, site.Path)
	if err != nil {
		t.Fatal(err)
	}
	if updatedSite.Raw != site.Raw {
		t.Fatal("site changed after no-op form save")
	}

	rev2, err := svc.Publish(ctx, PublishRequest{
		BaseRevision: 1,
		DraftVersion: ov.DraftVersion,
		Comment:      "publish first site",
	}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("publish rev2: %v", err)
	}
	if rev2.RevisionNumber != 2 {
		t.Fatalf("expected rev 2, got %d", rev2.RevisionNumber)
	}

	rev3, err := svc.Rollback(ctx, 1, RollbackRequest{Comment: "rollback to initial"}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatalf("rollback: %v", err)
	}
	if rev3.RevisionNumber != 3 || rev3.RollbackFrom == nil || *rev3.RollbackFrom != 1 {
		t.Fatalf("unexpected rollback revision: %+v", rev3)
	}
	ov, err = svc.GetDraftOverview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(ov.Sites) != 0 {
		t.Fatalf("expected rollback to restore the empty site list, got %d sites", len(ov.Sites))
	}

	// 5. Test Plugin Registry Search & Offline Cache fallback
	sr1, err := svc.SearchPlugins(ctx, "rate_limit", true)
	if err != nil || len(sr1.Packages) != 1 || sr1.Packages[0].Path != "github.com/mholt/caddy-ratelimit" {
		t.Fatalf("unexpected search result: %+v, err=%v", sr1, err)
	}
	// Take registry offline and force refresh -> must serve offline SQLite cache with updatedAt!
	*regOnline = false
	srOffline, err := svc.SearchPlugins(ctx, "cloudflare", true)
	if err != nil {
		t.Fatalf("expected offline cache fallback to succeed, got err: %v", err)
	}
	if !srOffline.OfflineStale || srOffline.UpdatedAt == nil || len(srOffline.Packages) != 1 {
		t.Fatalf("unexpected offline cache result: %+v", srOffline)
	}

	// 6. Test Echo v5 Auth + CSRF protection over HTTP
	loginBody, _ := json.Marshal(map[string]string{"username": "admin", "password": "secret-admin-123"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(loginBody))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", rec.Code, rec.Body.String())
	}
	var loginResp struct {
		CSRFToken string `json:"csrfToken"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginResp)
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 || loginResp.CSRFToken == "" {
		t.Fatalf("expected session cookie and csrfToken")
	}

	// Mutating request WITHOUT X-CSRF-Token should be 403
	resetReqNoCSRF := httptest.NewRequest(http.MethodPost, "/api/v1/draft/reset", nil)
	resetReqNoCSRF.AddCookie(cookies[0])
	rec2 := httptest.NewRecorder()
	e.ServeHTTP(rec2, resetReqNoCSRF)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without CSRF token, got %d", rec2.Code)
	}

	// Mutating request WITH X-CSRF-Token should be 200
	resetReqOK := httptest.NewRequest(http.MethodPost, "/api/v1/draft/reset", nil)
	resetReqOK.AddCookie(cookies[0])
	resetReqOK.Header.Set("X-CSRF-Token", loginResp.CSRFToken)
	rec3 := httptest.NewRecorder()
	e.ServeHTTP(rec3, resetReqOK)
	if rec3.Code != http.StatusOK {
		t.Fatalf("expected 200 with valid CSRF token, got %d: %s", rec3.Code, rec3.Body.String())
	}
}
