package db

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"

	"caddy-panel/internal/db/gen/client"
)

//go:embed init.sql
var initSQL string

type Store struct {
	SQL    *sql.DB
	Client *client.Client
}

func Open(ctx context.Context, dbPath string) (*Store, error) {
	if dbPath != ":memory:" && !strings.HasPrefix(dbPath, "file::memory:") {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o750); err != nil {
			return nil, fmt.Errorf("mkdir db dir: %w", err)
		}
	}

	dsn := dbPath
	if dsn == ":memory:" {
		dsn = "file::memory:?cache=shared&_time_format=sqlite&_pragma=foreign_keys(1)"
	} else if !strings.Contains(dsn, "?") {
		dsn = dsn + "?_time_format=sqlite&_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	} else if !strings.Contains(dsn, "_time_format=") {
		dsn = dsn + "&_time_format=sqlite"
	}

	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB.SetMaxOpenConns(1) // SQLite single-writer serialized safety with WAL

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	idempotentSQL := strings.ReplaceAll(initSQL, `CREATE TABLE "`, `CREATE TABLE IF NOT EXISTS "`)
	for _, tsCol := range []string{"created_at", "updated_at", "expires_at", "fetched_at", "started_at", "finished_at"} {
		idempotentSQL = strings.ReplaceAll(idempotentSQL, `"`+tsCol+`" TEXT`, `"`+tsCol+`" DATETIME`)
	}
	if _, err := sqlDB.ExecContext(ctx, idempotentSQL); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("apply schema: %w", err)
	}

	// Useful indexes for frequent queries
	indexes := []string{
		`CREATE INDEX IF NOT EXISTS "idx_Revision_is_active" ON "Revision" ("is_active");`,
		`CREATE INDEX IF NOT EXISTS "idx_DraftFile_sort_order" ON "DraftFile" ("sort_order", "path");`,
		`CREATE INDEX IF NOT EXISTS "idx_CaddyBinary_is_active" ON "CaddyBinary" ("is_active");`,
		`CREATE INDEX IF NOT EXISTS "idx_AsyncTask_created_at" ON "AsyncTask" ("created_at" DESC);`,
		`CREATE INDEX IF NOT EXISTS "idx_AuditLog_created_at" ON "AuditLog" ("created_at" DESC);`,
		`CREATE INDEX IF NOT EXISTS "idx_Session_expires_at" ON "Session" ("expires_at");`,
	}
	for _, idx := range indexes {
		if _, err := sqlDB.ExecContext(ctx, idx); err != nil {
			_ = sqlDB.Close()
			return nil, fmt.Errorf("create index: %w", err)
		}
	}

	c := client.New(sqlDB, client.WithDialect("sqlite"))
	return &Store{
		SQL:    sqlDB,
		Client: c,
	}, nil
}

func (s *Store) Close() error {
	if s == nil || s.Client == nil {
		return nil
	}
	return s.Client.Close()
}
