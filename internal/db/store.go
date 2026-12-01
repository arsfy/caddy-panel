package db

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/arsfy/gcorm/pkg/tooling/dbpush"

	"caddy-panel/internal/db/gen/client"
	"caddy-panel/schema"
)

type Store struct {
	SQL        *sql.DB
	Client     *client.Client
	PushResult *dbpush.Result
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

	sqlDB, err := openSQLiteDB(dsn, dateTimeColumnsFromSchema(schema.FS))
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB.SetMaxOpenConns(1) // SQLite single-writer serialized safety with WAL

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	pushRes, err := dbpush.Push(ctx, sqlDB, dbpush.Options{
		SchemaFS:         schema.FS,
		SchemaRoot:       ".",
		DatabaseURL:      dsn,
		AllowDestructive: false,
	})
	if err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("dbpush schema sync: %w", err)
	}
	logSchemaPushResult(slog.Default(), pushRes)

	c := client.New(sqlDB, client.WithDialect("sqlite"))
	return &Store{
		SQL:        sqlDB,
		Client:     c,
		PushResult: pushRes,
	}, nil
}

func logSchemaPushResult(logger *slog.Logger, res *dbpush.Result) {
	if logger == nil || res == nil {
		return
	}
	if res.Noop || res.ChangeCount == 0 {
		logger.Info("database schema sync: no changes detected",
			"provider", res.Provider,
			"models", res.ModelCount,
			"hash", res.SchemaHash,
		)
		return
	}
	logger.Info("database schema sync: applied schema changes",
		"provider", res.Provider,
		"models", res.ModelCount,
		"changes", res.ChangeCount,
		"appliedStatements", len(res.AppliedStatements),
		"hash", res.SchemaHash,
	)
	for i, stmt := range res.AppliedStatements {
		logger.Info("database schema change applied",
			"index", i+1,
			"sql", stmt,
		)
	}
}

func (s *Store) Close() error {
	if s == nil || s.Client == nil {
		return nil
	}
	return s.Client.Close()
}
