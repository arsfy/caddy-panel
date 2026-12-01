package supervisor

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"caddy-panel/internal/caddyfile"
)

type ConfigFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type ModuleInfo struct {
	Name     string `json:"name"`
	Version  string `json:"version,omitempty"`
	Standard bool   `json:"standard"`
}

type BinaryMetadata struct {
	BinaryID     string       `json:"binaryId,omitempty"`
	BinaryPath   string       `json:"binaryPath"`
	CaddyVersion string       `json:"caddyVersion"`
	SHA256       string       `json:"sha256"`
	SizeBytes    int64        `json:"sizeBytes"`
	Modules      []ModuleInfo `json:"modules"`
}

type ActiveState struct {
	Revision          int       `json:"revision"`
	BinaryID          string    `json:"binaryId"`
	BinaryPath        string    `json:"binaryPath"`
	BinarySHA256      string    `json:"binarySha256"`
	CaddyVersion      string    `json:"caddyVersion"`
	SnapshotDir       string    `json:"snapshotDir"`
	AdaptedConfigPath string    `json:"adaptedConfigPath"`
	UpdatedAt         time.Time `json:"updatedAt"`
}

type StatusResponse struct {
	Running        bool         `json:"running"`
	PID            int          `json:"pid"`
	StartedAt      *time.Time   `json:"startedAt,omitempty"`
	UptimeSeconds  int64        `json:"uptimeSeconds"`
	ActiveRevision int          `json:"activeRevision"`
	ActiveBinaryID string       `json:"activeBinaryId"`
	BinaryPath     string       `json:"binaryPath"`
	BinarySHA256   string       `json:"binarySha256"`
	CaddyVersion   string       `json:"caddyVersion"`
	AdminSocket    string       `json:"adminSocket"`
	Modules        []ModuleInfo `json:"modules,omitempty"`
	LastError      string       `json:"lastError,omitempty"`
	RecentLogs     []string     `json:"recentLogs,omitempty"`
}

type ValidateRequest struct {
	Files      []ConfigFile `json:"files"`
	BinaryPath string       `json:"binaryPath,omitempty"`
}

type ValidateResponse struct {
	Valid        bool                   `json:"valid"`
	Stage        string                 `json:"stage,omitempty"` // "adapt", "validate"
	AdaptedJSON  string                 `json:"adaptedJson,omitempty"`
	Diagnostics  []caddyfile.Diagnostic `json:"diagnostics,omitempty"`
	RawOutput    string                 `json:"rawOutput,omitempty"`
	CaddyVersion string                 `json:"caddyVersion,omitempty"`
	BinarySHA256 string                 `json:"binarySha256,omitempty"`
}

type ApplyConfigRequest struct {
	Revision     int          `json:"revision"`
	Files        []ConfigFile `json:"files"`
	ForceRestart bool         `json:"forceRestart"`
}

type ApplyConfigResponse struct {
	OK           bool                   `json:"ok"`
	Restarted    bool                   `json:"restarted"`
	RolledBack   bool                   `json:"rolledBack,omitempty"`
	AdaptedJSON  string                 `json:"adaptedJson,omitempty"`
	CaddyVersion string                 `json:"caddyVersion,omitempty"`
	BinarySHA256 string                 `json:"binarySha256,omitempty"`
	Diagnostics  []caddyfile.Diagnostic `json:"diagnostics,omitempty"`
	Error        string                 `json:"error,omitempty"`
}

type SwitchBinaryRequest struct {
	BinaryID      string `json:"binaryId"`
	CandidatePath string `json:"candidatePath"`
	DryRunOnly    bool   `json:"dryRunOnly,omitempty"`
}

type SwitchBinaryResponse struct {
	OK          bool                   `json:"ok"`
	RolledBack  bool                   `json:"rolledBack,omitempty"`
	BinaryMeta  *BinaryMetadata        `json:"binaryMeta,omitempty"`
	Diagnostics []caddyfile.Diagnostic `json:"diagnostics,omitempty"`
	RawOutput   string                 `json:"rawOutput,omitempty"`
	Error       string                 `json:"error,omitempty"`
}

type ManagerConfig struct {
	AdminSocketPath string // e.g. /run/caddy/admin.sock (private to Caddy container)
	StateDir        string // e.g. /var/lib/caddy-panel/state
	SnapshotsDir    string // e.g. /var/lib/caddy-panel/snapshots
	BinariesDir     string // e.g. /var/lib/caddy-panel/binaries
	BundledBinary   string // e.g. /opt/caddy-panel/base/caddy
	SeedDir         string // e.g. /etc/caddy-seed (contains initial Caddyfile + sites/)
	Logger          *slog.Logger
}

type Manager struct {
	cfg    ManagerConfig
	logger *slog.Logger

	mu          sync.Mutex
	active      *ActiveState
	activeMeta  *BinaryMetadata
	cmd         *exec.Cmd
	cmdDone     chan error
	startedAt   time.Time
	stopping    bool
	suppressMon bool
	lastErr     string

	logMu      sync.Mutex
	recentLogs []string
}

func NewManager(cfg ManagerConfig) *Manager {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Manager{
		cfg:    cfg,
		logger: cfg.Logger,
	}
}

func (m *Manager) appendLogLine(line string) {
	m.logMu.Lock()
	defer m.logMu.Unlock()
	const maxLines = 200
	m.recentLogs = append(m.recentLogs, line)
	if len(m.recentLogs) > maxLines {
		m.recentLogs = m.recentLogs[len(m.recentLogs)-maxLines:]
	}
}

func (m *Manager) getRecentLogs() []string {
	m.logMu.Lock()
	defer m.logMu.Unlock()
	out := make([]string, len(m.recentLogs))
	copy(out, m.recentLogs)
	return out
}

type logCaptureWriter struct {
	mgr    *Manager
	prefix string
	buf    bytes.Buffer
	mu     sync.Mutex
}

func (w *logCaptureWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf.Write(p)
	for {
		idx := bytes.IndexByte(w.buf.Bytes(), '\n')
		if idx < 0 {
			break
		}
		line := strings.TrimRight(string(w.buf.Next(idx+1)), "\r\n")
		if line != "" {
			w.mgr.appendLogLine(w.prefix + line)
		}
	}
	return len(p), nil
}

// Bootstrap initializes directories, registers bundled base binary, and recovers the last successful ActiveState (or seeds initial config).
func (m *Manager) Bootstrap(ctx context.Context) error {
	for _, dir := range []string{
		filepath.Dir(m.cfg.AdminSocketPath),
		m.cfg.StateDir,
		m.cfg.SnapshotsDir,
		m.cfg.BinariesDir,
	} {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return fmt.Errorf("mkdir %s: %w", dir, err)
		}
	}

	// Ensure base-default binary exists in BinariesDir if BundledBinary is provided
	baseDest := filepath.Join(m.cfg.BinariesDir, "base-default", "caddy")
	if m.cfg.BundledBinary != "" {
		if _, err := os.Stat(baseDest); errors.Is(err, os.ErrNotExist) {
			if _, srcErr := os.Stat(m.cfg.BundledBinary); srcErr == nil {
				if err := copyExecutable(m.cfg.BundledBinary, baseDest); err != nil {
					return fmt.Errorf("install bundled binary: %w", err)
				}
			}
		}
	}

	stateFile := filepath.Join(m.cfg.StateDir, "active.json")
	if data, err := os.ReadFile(stateFile); err == nil {
		var st ActiveState
		if jsonErr := json.Unmarshal(data, &st); jsonErr == nil {
			if fileExists(st.BinaryPath) && fileExists(st.AdaptedConfigPath) {
				m.logger.Info("recovering Caddy from last committed active state",
					"revision", st.Revision,
					"binaryId", st.BinaryID,
					"version", st.CaddyVersion,
				)
				meta, _ := InspectBinary(ctx, st.BinaryPath, st.BinaryID)
				m.mu.Lock()
				m.active = &st
				m.activeMeta = meta
				err := m.startChildLocked(st.BinaryPath, st.AdaptedConfigPath)
				m.mu.Unlock()
				if err != nil {
					return fmt.Errorf("start recovered caddy: %w", err)
				}
				if err := m.waitHealthy(ctx, 12*time.Second); err != nil {
					return fmt.Errorf("recovered caddy failed health check: %w", err)
				}
				return nil
			}
		}
	}

	// First boot fallback: seed from SeedDir if available
	binPath := baseDest
	if !fileExists(binPath) && fileExists(m.cfg.BundledBinary) {
		binPath = m.cfg.BundledBinary
	}
	if !fileExists(binPath) {
		m.logger.Warn("no bundled caddy binary found yet; waiting for apply-config/switch")
		return nil
	}

	seedFiles, err := loadSeedFiles(m.cfg.SeedDir)
	if err != nil || len(seedFiles) == 0 {
		seedFiles = []ConfigFile{{
			Path:    "Caddyfile",
			Content: "{\n}\n\nhttp:// {\n\trespond 404\n}\n",
		}}
	}

	res := m.ApplyConfig(ctx, ApplyConfigRequest{
		Revision:     1,
		Files:        seedFiles,
		ForceRestart: true,
	})
	if !res.OK {
		return fmt.Errorf("initial seed apply failed: %s", res.Error)
	}
	return nil
}

func (m *Manager) Shutdown(ctx context.Context) error {
	m.mu.Lock()
	m.stopping = true
	m.suppressMon = true
	err := m.stopChildLocked(5 * time.Second)
	m.mu.Unlock()
	return err
}

func (m *Manager) Status(ctx context.Context) StatusResponse {
	m.mu.Lock()
	defer m.mu.Unlock()

	var resp StatusResponse
	resp.AdminSocket = m.cfg.AdminSocketPath
	resp.LastError = m.lastErr
	resp.RecentLogs = m.getRecentLogs()

	if m.cmd != nil && m.cmd.Process != nil {
		select {
		case <-m.cmdDone:
			resp.Running = false
		default:
			resp.Running = true
			resp.PID = m.cmd.Process.Pid
			st := m.startedAt
			resp.StartedAt = &st
			resp.UptimeSeconds = int64(time.Since(st).Seconds())
		}
	}

	if m.active != nil {
		resp.ActiveRevision = m.active.Revision
		resp.ActiveBinaryID = m.active.BinaryID
		resp.BinaryPath = m.active.BinaryPath
		resp.BinarySHA256 = m.active.BinarySHA256
		resp.CaddyVersion = m.active.CaddyVersion
	}
	if m.activeMeta != nil {
		resp.Modules = m.activeMeta.Modules
	}
	return resp
}

// InspectBinary runs `caddy version` and `caddy list-modules --versions` and computes SHA-256.
func InspectBinary(ctx context.Context, binaryPath string, binaryID string) (*BinaryMetadata, error) {
	info, err := os.Stat(binaryPath)
	if err != nil {
		return nil, fmt.Errorf("stat binary: %w", err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("binary path %s is a directory", binaryPath)
	}

	sum, err := hashFileSHA256(binaryPath)
	if err != nil {
		return nil, err
	}

	verCtx, cancel1 := context.WithTimeout(ctx, 10*time.Second)
	defer cancel1()
	verOut, err := exec.CommandContext(verCtx, binaryPath, "version").CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("caddy version failed: %w (%s)", err, strings.TrimSpace(string(verOut)))
	}
	verLine := strings.TrimSpace(string(verOut))
	verFields := strings.Fields(verLine)
	caddyVer := verLine
	if len(verFields) > 0 {
		caddyVer = verFields[0]
	}

	modCtx, cancel2 := context.WithTimeout(ctx, 10*time.Second)
	defer cancel2()
	modOut, err := exec.CommandContext(modCtx, binaryPath, "list-modules", "--versions").CombinedOutput()
	var modules []ModuleInfo
	if err == nil {
		inNonStandard := false
		for _, rawLine := range strings.Split(string(modOut), "\n") {
			line := strings.TrimSpace(rawLine)
			if line == "" {
				continue
			}
			if strings.HasPrefix(line, "Non-standard modules") {
				inNonStandard = true
				continue
			}
			if strings.HasPrefix(line, "Standard modules") || strings.HasPrefix(line, "Unknown modules") {
				continue
			}
			fields := strings.Fields(line)
			if len(fields) == 0 {
				continue
			}
			// Module names always contain a dot or single namespace word without ':'
			if strings.HasSuffix(fields[0], ":") {
				continue
			}
			ver := ""
			if len(fields) >= 2 {
				ver = fields[1]
			}
			modules = append(modules, ModuleInfo{
				Name:     fields[0],
				Version:  ver,
				Standard: !inNonStandard && ver == "",
			})
		}
	}

	return &BinaryMetadata{
		BinaryID:     binaryID,
		BinaryPath:   binaryPath,
		CaddyVersion: caddyVer,
		SHA256:       sum,
		SizeBytes:    info.Size(),
		Modules:      modules,
	}, nil
}

// Validate runs `caddy adapt` and `caddy validate` against a materialized temp directory of files.
func (m *Manager) Validate(ctx context.Context, req ValidateRequest) ValidateResponse {
	binPath := req.BinaryPath
	if binPath == "" {
		m.mu.Lock()
		if m.active != nil {
			binPath = m.active.BinaryPath
		}
		m.mu.Unlock()
	}
	if binPath == "" {
		baseDest := filepath.Join(m.cfg.BinariesDir, "base-default", "caddy")
		if fileExists(baseDest) {
			binPath = baseDest
		} else {
			binPath = m.cfg.BundledBinary
		}
	}
	if !fileExists(binPath) {
		return ValidateResponse{
			Valid:     false,
			Stage:     "binary",
			RawOutput: "no Caddy binary available for validation",
			Diagnostics: []caddyfile.Diagnostic{{
				Message: "No Caddy binary available for validation",
				Raw:     "no Caddy binary available",
			}},
		}
	}

	tmpDir, err := os.MkdirTemp("", "caddy-validate-*")
	if err != nil {
		return ValidateResponse{
			Valid:     false,
			Stage:     "io",
			RawOutput: err.Error(),
		}
	}
	defer os.RemoveAll(tmpDir)

	if err := writeFilesToDir(tmpDir, req.Files); err != nil {
		return ValidateResponse{
			Valid:     false,
			Stage:     "io",
			RawOutput: err.Error(),
			Diagnostics: []caddyfile.Diagnostic{{
				Message: err.Error(),
				Raw:     err.Error(),
			}},
		}
	}

	mainPath := filepath.Join(tmpDir, "Caddyfile")
	adaptCtx, cancel1 := context.WithTimeout(ctx, 15*time.Second)
	defer cancel1()
	adaptCmd := exec.CommandContext(adaptCtx, binPath, "adapt", "--config", mainPath, "--adapter", "caddyfile")
	adaptCmd.Env = m.caddyEnv()
	var adaptStdout, adaptStderr bytes.Buffer
	adaptCmd.Stdout = &adaptStdout
	adaptCmd.Stderr = &adaptStderr
	if err := adaptCmd.Run(); err != nil {
		combined := strings.TrimSpace(adaptStderr.String() + "\n" + adaptStdout.String())
		return ValidateResponse{
			Valid:       false,
			Stage:       "adapt",
			Diagnostics: caddyfile.ParseDiagnostics(combined, tmpDir),
			RawOutput:   combined,
		}
	}

	adaptedJSON, err := injectPrivateAdminSocket(adaptStdout.Bytes(), m.cfg.AdminSocketPath)
	if err != nil {
		return ValidateResponse{
			Valid:     false,
			Stage:     "adapt",
			RawOutput: err.Error(),
			Diagnostics: []caddyfile.Diagnostic{{
				Message: err.Error(),
				Raw:     err.Error(),
			}},
		}
	}

	adaptedPath := filepath.Join(tmpDir, "adapted.json")
	if err := os.WriteFile(adaptedPath, adaptedJSON, 0o600); err != nil {
		return ValidateResponse{
			Valid:     false,
			Stage:     "io",
			RawOutput: err.Error(),
		}
	}

	valCtx, cancel2 := context.WithTimeout(ctx, 15*time.Second)
	defer cancel2()
	valCmd := exec.CommandContext(valCtx, binPath, "validate", "--config", adaptedPath)
	valCmd.Env = m.caddyEnv()
	valOut, err := valCmd.CombinedOutput()
	if err != nil {
		outStr := strings.TrimSpace(string(valOut))
		return ValidateResponse{
			Valid:       false,
			Stage:       "validate",
			Diagnostics: caddyfile.ParseDiagnostics(outStr, tmpDir),
			RawOutput:   outStr,
		}
	}

	meta, _ := InspectBinary(ctx, binPath, "")
	ver, sha := "", ""
	if meta != nil {
		ver = meta.CaddyVersion
		sha = meta.SHA256
	}

	return ValidateResponse{
		Valid:        true,
		AdaptedJSON:  string(adaptedJSON),
		CaddyVersion: ver,
		BinarySHA256: sha,
	}
}

// ApplyConfig validates, loads (via private Unix socket /load) or restarts Caddy subprocess,
// and atomically commits the active state ONLY upon verified success.
func (m *Manager) ApplyConfig(ctx context.Context, req ApplyConfigRequest) ApplyConfigResponse {
	valRes := m.Validate(ctx, ValidateRequest{Files: req.Files})
	if !valRes.Valid {
		errMsg := "Caddy configuration validation failed"
		if len(valRes.Diagnostics) > 0 {
			errMsg = valRes.Diagnostics[0].Message
		}
		return ApplyConfigResponse{
			OK:          false,
			Diagnostics: valRes.Diagnostics,
			Error:       errMsg,
		}
	}

	snapDir := filepath.Join(m.cfg.SnapshotsDir, fmt.Sprintf("rev-%d", req.Revision))
	tmpSnapDir := snapDir + ".tmp"
	_ = os.RemoveAll(tmpSnapDir)
	if err := os.MkdirAll(tmpSnapDir, 0o750); err != nil {
		return ApplyConfigResponse{OK: false, Error: fmt.Sprintf("mkdir snapshot: %v", err)}
	}
	if err := writeFilesToDir(tmpSnapDir, req.Files); err != nil {
		_ = os.RemoveAll(tmpSnapDir)
		return ApplyConfigResponse{OK: false, Error: fmt.Sprintf("write snapshot files: %v", err)}
	}
	adaptedPath := filepath.Join(tmpSnapDir, "adapted.json")
	if err := os.WriteFile(adaptedPath, []byte(valRes.AdaptedJSON), 0o600); err != nil {
		_ = os.RemoveAll(tmpSnapDir)
		return ApplyConfigResponse{OK: false, Error: fmt.Sprintf("write adapted.json: %v", err)}
	}
	_ = os.RemoveAll(snapDir)
	if err := os.Rename(tmpSnapDir, snapDir); err != nil {
		return ApplyConfigResponse{OK: false, Error: fmt.Sprintf("commit snapshot dir: %v", err)}
	}
	finalAdaptedPath := filepath.Join(snapDir, "adapted.json")

	m.mu.Lock()
	prevActive := m.active
	binID := "base-default"
	binPath := filepath.Join(m.cfg.BinariesDir, "base-default", "caddy")
	if prevActive != nil {
		binID = prevActive.BinaryID
		binPath = prevActive.BinaryPath
	} else if !fileExists(binPath) && fileExists(m.cfg.BundledBinary) {
		binPath = m.cfg.BundledBinary
	}

	isRunning := m.isChildRunningLocked()
	needRestart := req.ForceRestart || !isRunning
	m.mu.Unlock()

	if !needRestart {
		// Hot reload via private Unix socket POST /load
		if err := m.loadOverUnixSocket(ctx, []byte(valRes.AdaptedJSON)); err != nil {
			m.mu.Lock()
			m.lastErr = err.Error()
			m.mu.Unlock()
			return ApplyConfigResponse{
				OK:    false,
				Error: fmt.Sprintf("Caddy /load hot reload failed: %v", err),
			}
		}
		if err := m.waitHealthy(ctx, 8*time.Second); err != nil {
			return ApplyConfigResponse{
				OK:    false,
				Error: fmt.Sprintf("health check failed after Caddy /load: %v", err),
			}
		}
	} else {
		// Controlled subprocess restart (with automatic rollback to prevActive on failure)
		m.mu.Lock()
		m.suppressMon = true
		_ = m.stopChildLocked(5 * time.Second)
		startErr := m.startChildLocked(binPath, finalAdaptedPath)
		m.mu.Unlock()

		var checkErr error
		if startErr != nil {
			checkErr = startErr
		} else {
			checkErr = m.waitHealthy(ctx, 12*time.Second)
		}

		if checkErr != nil {
			rolledBack := false
			if prevActive != nil && fileExists(prevActive.BinaryPath) && fileExists(prevActive.AdaptedConfigPath) {
				m.logger.Error("subprocess restart failed; rolling back to previous active state", "error", checkErr)
				m.mu.Lock()
				_ = m.stopChildLocked(3 * time.Second)
				if rbErr := m.startChildLocked(prevActive.BinaryPath, prevActive.AdaptedConfigPath); rbErr == nil {
					rolledBack = true
				}
				m.suppressMon = false
				m.lastErr = checkErr.Error()
				m.mu.Unlock()
				_ = m.waitHealthy(ctx, 8*time.Second)
			} else {
				m.mu.Lock()
				m.suppressMon = false
				m.lastErr = checkErr.Error()
				m.mu.Unlock()
			}
			return ApplyConfigResponse{
				OK:         false,
				Restarted:  true,
				RolledBack: rolledBack,
				Error:      fmt.Sprintf("failed to restart Caddy subprocess: %v", checkErr),
			}
		}

		m.mu.Lock()
		m.suppressMon = false
		m.mu.Unlock()
	}

	meta, _ := InspectBinary(ctx, binPath, binID)
	newState := ActiveState{
		Revision:          req.Revision,
		BinaryID:          binID,
		BinaryPath:        binPath,
		BinarySHA256:      valRes.BinarySHA256,
		CaddyVersion:      valRes.CaddyVersion,
		SnapshotDir:       snapDir,
		AdaptedConfigPath: finalAdaptedPath,
		UpdatedAt:         time.Now().UTC(),
	}
	if meta != nil {
		newState.BinarySHA256 = meta.SHA256
		newState.CaddyVersion = meta.CaddyVersion
	}

	if err := m.persistActiveState(newState); err != nil {
		return ApplyConfigResponse{
			OK:    false,
			Error: fmt.Sprintf("failed to persist active state: %v", err),
		}
	}

	m.mu.Lock()
	m.active = &newState
	if meta != nil {
		m.activeMeta = meta
	}
	m.lastErr = ""
	m.mu.Unlock()

	return ApplyConfigResponse{
		OK:           true,
		Restarted:    needRestart,
		AdaptedJSON:  valRes.AdaptedJSON,
		CaddyVersion: newState.CaddyVersion,
		BinarySHA256: newState.BinarySHA256,
	}
}

// SwitchBinary validates the currently active config with the candidate binary,
// and (unless DryRunOnly) restarts Caddy with the candidate binary, automatically rolling back on failure.
func (m *Manager) SwitchBinary(ctx context.Context, req SwitchBinaryRequest) SwitchBinaryResponse {
	if !fileExists(req.CandidatePath) {
		return SwitchBinaryResponse{
			OK:    false,
			Error: fmt.Sprintf("candidate binary not found: %s", req.CandidatePath),
		}
	}

	meta, err := InspectBinary(ctx, req.CandidatePath, req.BinaryID)
	if err != nil {
		return SwitchBinaryResponse{
			OK:    false,
			Error: fmt.Sprintf("failed to inspect candidate binary metadata: %v", err),
		}
	}

	m.mu.Lock()
	prevActive := m.active
	m.mu.Unlock()

	if prevActive == nil {
		return SwitchBinaryResponse{
			OK:    false,
			Error: "no active configuration found; cannot switch binary",
		}
	}

	activeFiles, err := loadSeedFiles(prevActive.SnapshotDir)
	if err != nil || len(activeFiles) == 0 {
		return SwitchBinaryResponse{
			OK:    false,
			Error: fmt.Sprintf("failed to read active snapshot files: %v", err),
		}
	}

	valRes := m.Validate(ctx, ValidateRequest{
		Files:      activeFiles,
		BinaryPath: req.CandidatePath,
	})
	if !valRes.Valid {
		errMsg := "candidate binary failed validation against the active configuration (required plugins may be missing)"
		if len(valRes.Diagnostics) > 0 {
			errMsg = valRes.Diagnostics[0].Message
		}
		return SwitchBinaryResponse{
			OK:          false,
			BinaryMeta:  meta,
			Diagnostics: valRes.Diagnostics,
			RawOutput:   valRes.RawOutput,
			Error:       errMsg,
		}
	}

	if req.DryRunOnly {
		return SwitchBinaryResponse{
			OK:         true,
			BinaryMeta: meta,
		}
	}

	// Stage binary into managed BinariesDir/<BinaryID>/caddy
	destPath := filepath.Join(m.cfg.BinariesDir, req.BinaryID, "caddy")
	if filepath.Clean(req.CandidatePath) != filepath.Clean(destPath) {
		if err := copyExecutable(req.CandidatePath, destPath); err != nil {
			return SwitchBinaryResponse{
				OK:    false,
				Error: fmt.Sprintf("failed to copy candidate binary: %v", err),
			}
		}
	}
	meta.BinaryPath = destPath

	// Write candidate adapted config alongside snapshot so rollback keeps previous adapted.json untouched
	candidateAdaptedPath := filepath.Join(prevActive.SnapshotDir, fmt.Sprintf("adapted-%s.json", req.BinaryID))
	if err := os.WriteFile(candidateAdaptedPath, []byte(valRes.AdaptedJSON), 0o600); err != nil {
		return SwitchBinaryResponse{
			OK:    false,
			Error: fmt.Sprintf("failed to write candidate adapted config: %v", err),
		}
	}

	m.mu.Lock()
	m.suppressMon = true
	_ = m.stopChildLocked(5 * time.Second)
	startErr := m.startChildLocked(destPath, candidateAdaptedPath)
	m.mu.Unlock()

	var switchErr error
	if startErr != nil {
		switchErr = startErr
	} else {
		switchErr = m.waitHealthy(ctx, 12*time.Second)
	}

	if switchErr != nil {
		m.logger.Error("candidate binary failed startup/health check; rolling back to previous binary",
			"candidate", req.BinaryID,
			"previous", prevActive.BinaryID,
			"error", switchErr,
		)
		rolledBack := false
		m.mu.Lock()
		_ = m.stopChildLocked(3 * time.Second)
		if rbErr := m.startChildLocked(prevActive.BinaryPath, prevActive.AdaptedConfigPath); rbErr == nil {
			rolledBack = true
		}
		m.suppressMon = false
		m.lastErr = switchErr.Error()
		m.mu.Unlock()

		if rolledBack {
			if hbErr := m.waitHealthy(ctx, 10*time.Second); hbErr != nil {
				rolledBack = false
			}
		}

		return SwitchBinaryResponse{
			OK:         false,
			RolledBack: rolledBack,
			BinaryMeta: meta,
			Error:      fmt.Sprintf("candidate binary failed startup or health check; automatically rolled back to previous binary: %v", switchErr),
		}
	}

	newState := ActiveState{
		Revision:          prevActive.Revision,
		BinaryID:          req.BinaryID,
		BinaryPath:        destPath,
		BinarySHA256:      meta.SHA256,
		CaddyVersion:      meta.CaddyVersion,
		SnapshotDir:       prevActive.SnapshotDir,
		AdaptedConfigPath: candidateAdaptedPath,
		UpdatedAt:         time.Now().UTC(),
	}
	if err := m.persistActiveState(newState); err != nil {
		return SwitchBinaryResponse{
			OK:    false,
			Error: fmt.Sprintf("failed to atomically persist active binary state: %v", err),
		}
	}

	m.mu.Lock()
	m.active = &newState
	m.activeMeta = meta
	m.suppressMon = false
	m.lastErr = ""
	m.mu.Unlock()

	return SwitchBinaryResponse{
		OK:         true,
		BinaryMeta: meta,
	}
}

func (m *Manager) isChildRunningLocked() bool {
	if m.cmd == nil || m.cmd.Process == nil || m.cmdDone == nil {
		return false
	}
	select {
	case <-m.cmdDone:
		return false
	default:
		return true
	}
}

func (m *Manager) startChildLocked(binaryPath, adaptedConfigPath string) error {
	_ = os.Remove(m.cfg.AdminSocketPath)

	cmd := exec.Command(binaryPath, "run", "--config", adaptedConfigPath)
	cmd.Env = m.caddyEnv()
	cmd.Stdout = &logCaptureWriter{mgr: m, prefix: "[stdout] "}
	cmd.Stderr = &logCaptureWriter{mgr: m, prefix: "[stderr] "}

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("exec %s: %w", binaryPath, err)
	}

	done := make(chan error, 1)
	m.cmd = cmd
	m.cmdDone = done
	m.startedAt = time.Now()

	go func(c *exec.Cmd, ch chan error) {
		err := c.Wait()
		ch <- err
		close(ch)

		m.mu.Lock()
		shouldRecover := !m.stopping && !m.suppressMon && m.cmd == c && m.active != nil
		var recoverBin, recoverCfg string
		if shouldRecover {
			recoverBin = m.active.BinaryPath
			recoverCfg = m.active.AdaptedConfigPath
			if err != nil {
				m.lastErr = fmt.Sprintf("caddy exited unexpectedly: %v", err)
			}
		}
		m.mu.Unlock()

		if shouldRecover && fileExists(recoverBin) && fileExists(recoverCfg) {
			time.Sleep(1 * time.Second)
			m.mu.Lock()
			if !m.stopping && !m.suppressMon && !m.isChildRunningLocked() {
				m.logger.Warn("auto-restarting crashed Caddy subprocess from last committed version")
				_ = m.startChildLocked(recoverBin, recoverCfg)
			}
			m.mu.Unlock()
		}
	}(cmd, done)

	return nil
}

func (m *Manager) stopChildLocked(timeout time.Duration) error {
	if m.cmd == nil || m.cmd.Process == nil {
		return nil
	}
	done := m.cmdDone
	select {
	case <-done:
		m.cmd = nil
		return nil
	default:
	}

	_ = m.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-done:
		m.cmd = nil
		return nil
	case <-time.After(timeout):
		_ = m.cmd.Process.Kill()
		<-done
		m.cmd = nil
		return nil
	}
}

func (m *Manager) adminHTTPClient() *http.Client {
	sock := m.cfg.AdminSocketPath
	return &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", sock)
			},
		},
	}
}

func (m *Manager) loadOverUnixSocket(ctx context.Context, adaptedJSON []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://localhost/load", bytes.NewReader(adaptedJSON))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cache-Control", "must-revalidate")

	resp, err := m.adminHTTPClient().Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func (m *Manager) waitHealthy(ctx context.Context, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	client := m.adminHTTPClient()

	for time.Now().Before(deadline) {
		m.mu.Lock()
		done := m.cmdDone
		m.mu.Unlock()

		if done != nil {
			select {
			case err := <-done:
				return fmt.Errorf("caddy subprocess exited prematurely (%v)", err)
			default:
			}
		}

		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost/config/", nil)
		resp, err := client.Do(req)
		if err == nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				// Confirm process remains stable for 150ms
				time.Sleep(150 * time.Millisecond)
				if done != nil {
					select {
					case exitErr := <-done:
						return fmt.Errorf("caddy exited right after startup (%v)", exitErr)
					default:
					}
				}
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(150 * time.Millisecond):
		}
	}
	return fmt.Errorf("timed out waiting for Caddy Admin Unix socket %s", m.cfg.AdminSocketPath)
}

func (m *Manager) persistActiveState(st ActiveState) error {
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	target := filepath.Join(m.cfg.StateDir, "active.json")
	tmp := target + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	_ = f.Sync()
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

func (m *Manager) caddyEnv() []string {
	env := os.Environ()
	// Support reading METRICS_TOKEN_FILE if configured as a Docker secret
	if tokFile := os.Getenv("METRICS_TOKEN_FILE"); tokFile != "" {
		if b, err := os.ReadFile(tokFile); err == nil {
			tok := strings.TrimSpace(string(b))
			if tok != "" {
				env = append(env, "METRICS_TOKEN="+tok)
			}
		}
	}
	return env
}

func injectPrivateAdminSocket(adapted []byte, adminSockPath string) ([]byte, error) {
	var doc map[string]any
	if err := json.Unmarshal(adapted, &doc); err != nil {
		return nil, fmt.Errorf("parse adapted JSON: %w", err)
	}
	if doc == nil {
		doc = make(map[string]any)
	}
	adminListen := "unix/" + adminSockPath
	doc["admin"] = map[string]any{
		"listen": adminListen,
		"config": map[string]any{
			"persist": false,
		},
	}
	return json.MarshalIndent(doc, "", "  ")
}

func writeFilesToDir(baseDir string, files []ConfigFile) error {
	cleanBase := filepath.Clean(baseDir)
	for _, f := range files {
		rel := filepath.Clean(filepath.FromSlash(f.Path))
		if rel == "." || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
			return fmt.Errorf("invalid config path: %q", f.Path)
		}
		full := filepath.Join(cleanBase, rel)
		if !strings.HasPrefix(full, cleanBase+string(filepath.Separator)) {
			return fmt.Errorf("path traversal rejected: %q", f.Path)
		}
		if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
			return err
		}
		if err := os.WriteFile(full, []byte(f.Content), 0o640); err != nil {
			return err
		}
	}
	return nil
}

func loadSeedFiles(dir string) ([]ConfigFile, error) {
	if dir == "" {
		return nil, nil
	}
	var out []ConfigFile
	mainFile := filepath.Join(dir, "Caddyfile")
	if b, err := os.ReadFile(mainFile); err == nil {
		out = append(out, ConfigFile{
			Path:    "Caddyfile",
			Content: string(b),
		})
	}
	sitesDir := filepath.Join(dir, "sites")
	if entries, err := os.ReadDir(sitesDir); err == nil {
		var names []string
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".caddy") {
				names = append(names, e.Name())
			}
		}
		sort.Strings(names)
		for _, name := range names {
			b, err := os.ReadFile(filepath.Join(sitesDir, name))
			if err != nil {
				return nil, err
			}
			out = append(out, ConfigFile{
				Path:    "sites/" + name,
				Content: string(b),
			})
		}
	}
	return out, nil
}

func copyExecutable(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	tmp := dst + ".tmp"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		_ = os.Remove(tmp)
		return err
	}
	_ = out.Sync()
	if err := out.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

func hashFileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func fileExists(path string) bool {
	if path == "" {
		return false
	}
	st, err := os.Stat(path)
	return err == nil && !st.IsDir()
}

// reManagedBinaryID restricts binary IDs to a single safe path segment.
var reManagedBinaryID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

// ProtectedBinaryID is the bundled baseline binary kept as a last-resort fallback.
const ProtectedBinaryID = "base-default"

type DeleteBinaryRequest struct {
	BinaryID string `json:"binaryId"`
}

type DeleteBinaryResponse struct {
	OK      bool   `json:"ok"`
	Removed bool   `json:"removed"` // false when nothing was staged for this ID
	Error   string `json:"error,omitempty"`
}

// DeleteBinary removes a staged binary from BinariesDir/<id>. The active binary
// (and the binary of the running process) and the bundled baseline are refused.
// Deleting an ID that was never staged succeeds with Removed=false.
func (m *Manager) DeleteBinary(_ context.Context, req DeleteBinaryRequest) DeleteBinaryResponse {
	id := req.BinaryID
	if !reManagedBinaryID.MatchString(id) || strings.Contains(id, "..") {
		return DeleteBinaryResponse{Error: fmt.Sprintf("invalid binary ID: %q", id)}
	}
	if id == ProtectedBinaryID {
		return DeleteBinaryResponse{Error: "the bundled baseline binary cannot be deleted"}
	}
	dir := filepath.Join(m.cfg.BinariesDir, id)

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active != nil {
		if m.active.BinaryID == id || isWithinDir(m.active.BinaryPath, dir) {
			return DeleteBinaryResponse{Error: "refusing to delete the active Caddy binary"}
		}
	}
	if m.cmd != nil && m.cmd.Path != "" && isWithinDir(m.cmd.Path, dir) {
		return DeleteBinaryResponse{Error: "refusing to delete the binary of the running Caddy process"}
	}

	if _, err := os.Stat(dir); errors.Is(err, os.ErrNotExist) {
		return DeleteBinaryResponse{OK: true, Removed: false}
	}
	if err := os.RemoveAll(dir); err != nil {
		return DeleteBinaryResponse{Error: fmt.Sprintf("remove %s: %v", dir, err)}
	}
	m.logger.Info("deleted staged caddy binary", "binaryId", id, "dir", dir)
	return DeleteBinaryResponse{OK: true, Removed: true}
}

func isWithinDir(path, dir string) bool {
	if path == "" {
		return false
	}
	rel, err := filepath.Rel(filepath.Clean(dir), filepath.Clean(path))
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
