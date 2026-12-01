package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"io/fs"
	"strings"
	"time"
	"unicode"

	"github.com/arsfy/gcorm/pkg/schema/compiler"
	"github.com/arsfy/gcorm/pkg/schema/ir"
	"github.com/arsfy/gcorm/pkg/schema/parser"
	sqlite "modernc.org/sqlite"
)

var sqliteTimeFormats = []string{
	"2006-01-02 15:04:05.999999999-07:00",
	"2006-01-02T15:04:05.999999999-07:00",
	time.RFC3339Nano,
	"2006-01-02 15:04:05.999999999",
	"2006-01-02T15:04:05.999999999",
	"2006-01-02 15:04",
	"2006-01-02T15:04",
	"2006-01-02",
}

func dateTimeColumnsFromSchema(schemaFS fs.FS) map[string]bool {
	cols := make(map[string]bool)
	entries, err := fs.Glob(schemaFS, "*.gcorm")
	if err != nil || len(entries) == 0 {
		return cols
	}
	files := make(map[string][]byte, len(entries))
	for _, name := range entries {
		data, err := fs.ReadFile(schemaFS, name)
		if err != nil {
			continue
		}
		files[name] = data
	}
	ds, err := parser.ParseMulti(files)
	if err != nil {
		return cols
	}
	res := compiler.Compile(ds)
	if res == nil || res.Schema == nil {
		return cols
	}
	for _, model := range res.Schema.Models {
		for _, f := range model.Fields {
			if f.Type == ir.FieldKindScalar && f.ScalarType == "DateTime" {
				cols[fieldDBColumnName(f)] = true
			}
		}
	}
	return cols
}

func fieldDBColumnName(f *ir.Field) string {
	if f.DBName != "" {
		return f.DBName
	}
	var b strings.Builder
	for i, r := range f.Name {
		if unicode.IsUpper(r) && i > 0 {
			b.WriteByte('_')
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

func parseSQLiteTime(s string) (time.Time, bool) {
	for _, layout := range sqliteTimeFormats {
		if t, err := time.Parse(layout, s); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

// openSQLiteDB opens a SQLite connection pool that transparently decodes
// TEXT-typed DateTime columns (emitted by GCORM v0.2.2 dbpush) into time.Time
// so generated GCORM clients can scan them without schema drift.
func openSQLiteDB(dsn string, dateTimeCols map[string]bool) (*sql.DB, error) {
	base, err := sqlite.NewConnector(dsn)
	if err != nil {
		return nil, err
	}
	return sql.OpenDB(&timeAwareConnector{
		Connector:    base,
		dateTimeCols: dateTimeCols,
	}), nil
}

type timeAwareConnector struct {
	driver.Connector
	dateTimeCols map[string]bool
}

func (c *timeAwareConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	return &timeAwareConn{
		conn:         conn,
		dateTimeCols: c.dateTimeCols,
	}, nil
}

type timeAwareConn struct {
	conn         driver.Conn
	dateTimeCols map[string]bool
}

func (c *timeAwareConn) Unwrap() driver.Conn { return c.conn }

func (c *timeAwareConn) Prepare(query string) (driver.Stmt, error) {
	st, err := c.conn.Prepare(query)
	if err != nil {
		return nil, err
	}
	return &timeAwareStmt{stmt: st, dateTimeCols: c.dateTimeCols}, nil
}

func (c *timeAwareConn) PrepareContext(ctx context.Context, query string) (driver.Stmt, error) {
	if pc, ok := c.conn.(driver.ConnPrepareContext); ok {
		st, err := pc.PrepareContext(ctx, query)
		if err != nil {
			return nil, err
		}
		return &timeAwareStmt{stmt: st, dateTimeCols: c.dateTimeCols}, nil
	}
	return c.Prepare(query)
}

func (c *timeAwareConn) Close() error              { return c.conn.Close() }
func (c *timeAwareConn) Begin() (driver.Tx, error) { return c.conn.Begin() }

func (c *timeAwareConn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	if bt, ok := c.conn.(driver.ConnBeginTx); ok {
		return bt.BeginTx(ctx, opts)
	}
	return c.conn.Begin()
}

func (c *timeAwareConn) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	if ec, ok := c.conn.(driver.ExecerContext); ok {
		return ec.ExecContext(ctx, query, args)
	}
	return nil, driver.ErrSkip
}

func (c *timeAwareConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	if qc, ok := c.conn.(driver.QueryerContext); ok {
		rows, err := qc.QueryContext(ctx, query, args)
		if err != nil {
			return nil, err
		}
		return wrapRows(rows, c.dateTimeCols), nil
	}
	return nil, driver.ErrSkip
}

func (c *timeAwareConn) Ping(ctx context.Context) error {
	if p, ok := c.conn.(driver.Pinger); ok {
		return p.Ping(ctx)
	}
	return nil
}

func (c *timeAwareConn) ResetSession(ctx context.Context) error {
	if r, ok := c.conn.(driver.SessionResetter); ok {
		return r.ResetSession(ctx)
	}
	return nil
}

func (c *timeAwareConn) IsValid() bool {
	if v, ok := c.conn.(driver.Validator); ok {
		return v.IsValid()
	}
	return true
}

type timeAwareStmt struct {
	stmt         driver.Stmt
	dateTimeCols map[string]bool
}

func (s *timeAwareStmt) Close() error  { return s.stmt.Close() }
func (s *timeAwareStmt) NumInput() int { return s.stmt.NumInput() }

func (s *timeAwareStmt) Exec(args []driver.Value) (driver.Result, error) {
	return s.stmt.Exec(args)
}

func (s *timeAwareStmt) ExecContext(ctx context.Context, args []driver.NamedValue) (driver.Result, error) {
	if ec, ok := s.stmt.(driver.StmtExecContext); ok {
		return ec.ExecContext(ctx, args)
	}
	return nil, driver.ErrSkip
}

func (s *timeAwareStmt) Query(args []driver.Value) (driver.Rows, error) {
	rows, err := s.stmt.Query(args)
	if err != nil {
		return nil, err
	}
	return wrapRows(rows, s.dateTimeCols), nil
}

func (s *timeAwareStmt) QueryContext(ctx context.Context, args []driver.NamedValue) (driver.Rows, error) {
	if qc, ok := s.stmt.(driver.StmtQueryContext); ok {
		rows, err := qc.QueryContext(ctx, args)
		if err != nil {
			return nil, err
		}
		return wrapRows(rows, s.dateTimeCols), nil
	}
	return nil, driver.ErrSkip
}

type timeAwareRows struct {
	driver.Rows
	timeIdx []int
}

func wrapRows(rows driver.Rows, dateTimeCols map[string]bool) driver.Rows {
	if len(dateTimeCols) == 0 {
		return rows
	}
	cols := rows.Columns()
	var idx []int
	for i, col := range cols {
		if dateTimeCols[col] {
			idx = append(idx, i)
		}
	}
	if len(idx) == 0 {
		return rows
	}
	return &timeAwareRows{Rows: rows, timeIdx: idx}
}

func (r *timeAwareRows) Next(dest []driver.Value) error {
	if err := r.Rows.Next(dest); err != nil {
		return err
	}
	for _, i := range r.timeIdx {
		if i >= len(dest) {
			continue
		}
		if s, ok := dest[i].(string); ok {
			if t, parsed := parseSQLiteTime(s); parsed {
				dest[i] = t
			}
		}
	}
	return nil
}
