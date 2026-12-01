package builder

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWorkerDeleteArtifacts(t *testing.T) {
	dir := t.TempDir()
	w := NewWorker(WorkerConfig{ArtifactsDir: dir})

	for _, id := range []string{"build-done", "build-running"} {
		if err := os.MkdirAll(filepath.Join(dir, id), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, id, "caddy"), []byte("bin"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	w.jobs["build-done"] = &BuildJobState{JobID: "build-done", Status: "succeeded"}
	w.jobs["build-running"] = &BuildJobState{JobID: "build-running", Status: "running"}

	if err := w.DeleteArtifacts("build-running"); !errors.Is(err, ErrJobInProgress) {
		t.Fatalf("running job: expected ErrJobInProgress, got %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "build-running", "caddy")); err != nil {
		t.Fatalf("running job artifacts must survive: %v", err)
	}

	if err := w.DeleteArtifacts("../escape"); err == nil {
		t.Fatal("expected invalid job ID error")
	}

	if err := w.DeleteArtifacts("build-done"); err != nil {
		t.Fatalf("delete build-done: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "build-done")); !os.IsNotExist(err) {
		t.Fatalf("artifacts should be gone, stat err = %v", err)
	}
	if _, ok := w.GetJob("build-done"); ok {
		t.Fatal("job should be forgotten")
	}
	// Idempotent.
	if err := w.DeleteArtifacts("build-done"); err != nil {
		t.Fatalf("repeat delete: %v", err)
	}
}
