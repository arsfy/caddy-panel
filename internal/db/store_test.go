package db

import (
	"bytes"
	"context"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"caddy-panel/internal/db/gen/query"
)

func TestOpenRunsDBPushAndLogsSchemaChanges(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "panel.db")

	var firstLogs bytes.Buffer
	prevLogger := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&firstLogs, &slog.HandlerOptions{Level: slog.LevelInfo})))
	t.Cleanup(func() { slog.SetDefault(prevLogger) })

	store1, err := Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("first Open failed: %v", err)
	}
	if store1.PushResult == nil || store1.PushResult.Noop || store1.PushResult.ChangeCount == 0 {
		t.Fatalf("expected initial dbpush to apply changes, got %+v", store1.PushResult)
	}
	if !strings.Contains(firstLogs.String(), "database schema sync: applied schema changes") {
		t.Fatalf("expected change summary log, got:\n%s", firstLogs.String())
	}
	if !strings.Contains(firstLogs.String(), "database schema change applied") {
		t.Fatalf("expected per-statement change log, got:\n%s", firstLogs.String())
	}

	// Verify DateTime and nullable *DateTime fields round-trip cleanly.
	now := time.Now().UTC().Truncate(time.Second)
	if _, err := store1.Client.AsyncTask.Create().
		Set(
			query.AsyncTask.TaskId.Set("task-1"),
			query.AsyncTask.TaskType.Set("build"),
			query.AsyncTask.Status.Set("running"),
			query.AsyncTask.ParamsJson.Set("{}"),
			query.AsyncTask.LogText.Set("started"),
			query.AsyncTask.StartedAt.Set(now),
			query.AsyncTask.CreatedBy.Set("admin"),
		).
		Do(ctx); err != nil {
		t.Fatalf("create AsyncTask failed: %v", err)
	}
	task, err := store1.Client.AsyncTask.FindUnique(ctx, query.AsyncTask.TaskId.Equals("task-1"))
	if err != nil {
		t.Fatalf("find AsyncTask failed: %v", err)
	}
	if task == nil || task.CreatedAt.IsZero() || task.StartedAt == nil || !task.StartedAt.Equal(now) {
		t.Fatalf("unexpected AsyncTask timestamps: %+v", task)
	}
	if err := store1.Close(); err != nil {
		t.Fatalf("close store1: %v", err)
	}

	var secondLogs bytes.Buffer
	slog.SetDefault(slog.New(slog.NewTextHandler(&secondLogs, &slog.HandlerOptions{Level: slog.LevelInfo})))

	store2, err := Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("second Open failed: %v", err)
	}
	defer store2.Close()

	if store2.PushResult == nil || !store2.PushResult.Noop || store2.PushResult.ChangeCount != 0 {
		t.Fatalf("expected second dbpush to be noop, got %+v", store2.PushResult)
	}
	if !strings.Contains(secondLogs.String(), "database schema sync: no changes detected") {
		t.Fatalf("expected noop log, got:\n%s", secondLogs.String())
	}
}
