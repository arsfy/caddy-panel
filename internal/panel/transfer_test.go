package panel

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"testing"
	"time"
)

func TestExportImportRoundTrip(t *testing.T) {
	svc, _, _, cleanup := setupTestPanel(t)
	defer cleanup()
	ctx := context.Background()

	ov, err := svc.GetDraftOverview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a := "a.example.com {\n\trespond \"a\"\n}\n"
	if ov, err = svc.SaveDraft(ctx, SaveDraftRequest{
		BaseRevision: ov.BaseRevision, DraftVersion: ov.DraftVersion,
		Upserts: []DraftUpsertItem{{Path: "sites/a.caddy", Raw: &a}},
	}, "admin", "127.0.0.1"); err != nil {
		t.Fatal(err)
	}

	// 1. Export the draft and re-import it: nothing changes.
	exp, err := svc.Export(ctx, ExportRequest{Source: "draft", Format: "zip"}, "admin", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if exp.FileCount != 2 {
		t.Fatalf("exported %d files, want 2 (Caddyfile + sites/a.caddy)", exp.FileCount)
	}
	pv, err := svc.PreviewImport(ctx, exp.FileName, exp.Data, ImportOptions{Mode: "replace", IncludeMain: true})
	if err != nil {
		t.Fatal(err)
	}
	if pv.HasChanges || pv.Unchanged != 2 || pv.Manifest == nil || pv.Manifest.Source != "draft" {
		t.Fatalf("round trip should be a no-op: %+v", pv)
	}

	// 2. tar.gz with a wrapping folder, a loose site file and macOS junk; replace mode.
	tgz, err := writeTarGz([]archiveEntry{
		{name: "etc-caddy/sites/b.caddy", data: []byte("b.example.com {\r\n\trespond \"b\"\r\n}\r\n")},
		{name: "etc-caddy/c.caddy", data: []byte("c.example.com {\n\trespond \"c\"\n}\n")},
		{name: "etc-caddy/README.md", data: []byte("notes")},
		{name: "etc-caddy/._b.caddy", data: []byte{0, 1}},
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	pv, err = svc.PreviewImport(ctx, "backup.tar.gz", tgz, ImportOptions{Mode: "replace"})
	if err != nil {
		t.Fatal(err)
	}
	if pv.Added != 2 || pv.Deleted != 1 || pv.Modified != 0 || len(pv.Skipped) != 1 {
		t.Fatalf("unexpected plan: added=%d deleted=%d modified=%d skipped=%+v", pv.Added, pv.Deleted, pv.Modified, pv.Skipped)
	}

	res, err := svc.ApplyImport(ctx, "backup.tar.gz", tgz, ImportOptions{Mode: "replace"}, ov.BaseRevision, ov.DraftVersion, "admin", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	paths := map[string]bool{}
	for _, s := range res.Draft.Sites {
		paths[s.Path] = true
	}
	if !paths["sites/b.caddy"] || !paths["sites/c.caddy"] || paths["sites/a.caddy"] {
		t.Fatalf("draft sites after replace import: %v", paths)
	}
	b, err := svc.GetDraftFile(ctx, "sites/b.caddy")
	if err != nil || bytes.Contains([]byte(b.Raw), []byte("\r")) {
		t.Fatalf("CRLF should be normalized: %q (%v)", b.Raw, err)
	}

	// Stale draft version is rejected by the normal optimistic concurrency check.
	if _, err := svc.ApplyImport(ctx, exp.FileName, exp.Data, ImportOptions{Mode: "merge"}, ov.BaseRevision, ov.DraftVersion, "admin", "127.0.0.1"); err == nil {
		t.Fatal("expected STALE_DRAFT for an outdated draft version")
	}

	// 3. Path traversal is rejected.
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.Create("../sites/evil.caddy")
	_, _ = w.Write([]byte("evil {\n}\n"))
	_ = zw.Close()
	_, err = svc.PreviewImport(ctx, "evil.zip", buf.Bytes(), ImportOptions{})
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Code != "INVALID_ARCHIVE" {
		t.Fatalf("expected INVALID_ARCHIVE for path traversal, got %v", err)
	}
}
