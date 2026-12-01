package supervisor

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func stageBinary(t *testing.T, dir, id string) string {
	t.Helper()
	p := filepath.Join(dir, id, "caddy")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestManagerDeleteBinary(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	activePath := stageBinary(t, dir, "current")
	stageBinary(t, dir, "old-build")
	stageBinary(t, dir, ProtectedBinaryID)

	m := NewManager(ManagerConfig{BinariesDir: dir})
	m.active = &ActiveState{BinaryID: "current", BinaryPath: activePath}

	for _, tc := range []struct{ id, why string }{
		{"current", "active binary"},
		{ProtectedBinaryID, "bundled baseline"},
		{"../current", "path traversal"},
		{"a/b", "nested path"},
		{"", "empty id"},
	} {
		if res := m.DeleteBinary(ctx, DeleteBinaryRequest{BinaryID: tc.id}); res.OK {
			t.Fatalf("%s (%q): expected refusal", tc.why, tc.id)
		}
	}
	if _, err := os.Stat(activePath); err != nil {
		t.Fatalf("active binary must survive: %v", err)
	}

	res := m.DeleteBinary(ctx, DeleteBinaryRequest{BinaryID: "old-build"})
	if !res.OK || !res.Removed {
		t.Fatalf("delete old-build: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(dir, "old-build")); !os.IsNotExist(err) {
		t.Fatalf("old-build dir should be gone, stat err = %v", err)
	}

	// Idempotent: deleting again (or an ID that was never staged) succeeds without removing anything.
	if res := m.DeleteBinary(ctx, DeleteBinaryRequest{BinaryID: "old-build"}); !res.OK || res.Removed {
		t.Fatalf("repeat delete: %+v", res)
	}
}
