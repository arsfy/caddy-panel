package builder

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
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"caddy-panel/internal/supervisor"
)

type PluginSpec struct {
	PackagePath string `json:"packagePath"`
	Version     string `json:"version,omitempty"`
}

type BuildRequest struct {
	JobID        string       `json:"jobId"`
	CaddyVersion string       `json:"caddyVersion,omitempty"` // e.g. "latest" or "v2.11.4"
	Plugins      []PluginSpec `json:"plugins"`
	TargetOS     string       `json:"targetOs,omitempty"`   // defaults to "linux"
	TargetArch   string       `json:"targetArch,omitempty"` // defaults to runtime.GOARCH
}

type BuildJobState struct {
	JobID        string                  `json:"jobId"`
	Status       string                  `json:"status"` // "queued", "running", "succeeded", "failed"
	Request      BuildRequest            `json:"request"`
	LogText      string                  `json:"logText"`
	ArtifactPath string                  `json:"artifactPath,omitempty"`
	SHA256       string                  `json:"sha256,omitempty"`
	SizeBytes    int64                   `json:"sizeBytes,omitempty"`
	CaddyVersion string                  `json:"caddyVersion,omitempty"`
	Modules      []supervisor.ModuleInfo `json:"modules,omitempty"`
	Error        string                  `json:"error,omitempty"`
	StartedAt    *time.Time              `json:"startedAt,omitempty"`
	FinishedAt   *time.Time              `json:"finishedAt,omitempty"`
}

var (
	reJobID        = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$`)
	reCaddyVersion = regexp.MustCompile(`^(latest|master|v?[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9._-]+)?|[0-9a-f]{7,40})$`)
	rePackagePath  = regexp.MustCompile(`^[a-zA-Z0-9._-]+(\.[a-zA-Z0-9._-]+)+(/[a-zA-Z0-9._~-]+)+$`)
	rePluginVer    = regexp.MustCompile(`^(latest|master|main|v?[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9._-]+)?(\+[a-zA-Z0-9._-]+)?|[0-9a-f]{7,40})$`)
)

func ValidateBuildRequest(req BuildRequest) error {
	if !reJobID.MatchString(req.JobID) {
		return fmt.Errorf("invalid job ID: %q", req.JobID)
	}
	if req.CaddyVersion != "" && !reCaddyVersion.MatchString(req.CaddyVersion) {
		return fmt.Errorf("invalid Caddy version format: %q", req.CaddyVersion)
	}
	seen := make(map[string]bool)
	for _, p := range req.Plugins {
		pkg := strings.TrimSpace(p.PackagePath)
		if !rePackagePath.MatchString(pkg) || strings.Contains(pkg, "..") || strings.HasPrefix(pkg, "-") {
			return fmt.Errorf("invalid plugin package path: %q", p.PackagePath)
		}
		if seen[pkg] {
			return fmt.Errorf("duplicate plugin package path: %q", pkg)
		}
		seen[pkg] = true
		ver := strings.TrimSpace(p.Version)
		if ver != "" && !rePluginVer.MatchString(ver) {
			return fmt.Errorf("invalid version format for plugin %s: %q", pkg, p.Version)
		}
	}
	return nil
}

type WorkerConfig struct {
	CacheDir     string // e.g. /cache
	ArtifactsDir string // e.g. /artifacts
	XCaddyBin    string // defaults to "xcaddy"
	GoProxy      string // optional GOPROXY
	Logger       *slog.Logger
}

type Worker struct {
	cfg    WorkerConfig
	logger *slog.Logger

	mu        sync.RWMutex
	jobs      map[string]*BuildJobState
	buildLock sync.Mutex // serialize xcaddy builds in isolated builder container
}

func NewWorker(cfg WorkerConfig) *Worker {
	if cfg.XCaddyBin == "" {
		cfg.XCaddyBin = "xcaddy"
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Worker{
		cfg:    cfg,
		logger: cfg.Logger,
		jobs:   make(map[string]*BuildJobState),
	}
}

func (w *Worker) Submit(req BuildRequest) (*BuildJobState, error) {
	if err := ValidateBuildRequest(req); err != nil {
		return nil, err
	}
	if req.TargetOS == "" {
		req.TargetOS = "linux"
	}
	if req.TargetArch == "" {
		req.TargetArch = runtime.GOARCH
	}

	w.mu.Lock()
	if existing, exists := w.jobs[req.JobID]; exists {
		cp := *existing
		w.mu.Unlock()
		return &cp, nil
	}
	st := &BuildJobState{
		JobID:   req.JobID,
		Status:  "queued",
		Request: req,
	}
	w.jobs[req.JobID] = st
	cp := *st
	w.mu.Unlock()

	go w.runBuild(req)
	return &cp, nil
}

func (w *Worker) GetJob(jobID string) (*BuildJobState, bool) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	st, ok := w.jobs[jobID]
	if !ok {
		return nil, false
	}
	cp := *st
	return &cp, true
}

type liveJobWriter struct {
	worker *Worker
	jobID  string
	mu     sync.Mutex
	buf    bytes.Buffer
}

func (lw *liveJobWriter) Write(p []byte) (int, error) {
	lw.mu.Lock()
	lw.buf.Write(p)
	text := lw.buf.String()
	lw.mu.Unlock()

	lw.worker.mu.Lock()
	if st, ok := lw.worker.jobs[lw.jobID]; ok {
		st.LogText = text
	}
	lw.worker.mu.Unlock()
	return len(p), nil
}

func (w *Worker) runBuild(req BuildRequest) {
	w.buildLock.Lock()
	defer w.buildLock.Unlock()

	now := time.Now().UTC()
	w.mu.Lock()
	st := w.jobs[req.JobID]
	st.Status = "running"
	st.StartedAt = &now
	w.mu.Unlock()

	outDir := filepath.Join(w.cfg.ArtifactsDir, req.JobID)
	outBin := filepath.Join(outDir, "caddy")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		w.finishFailed(req.JobID, fmt.Sprintf("mkdir artifact dir: %v", err))
		return
	}
	_ = os.MkdirAll(filepath.Join(w.cfg.CacheDir, "go-build"), 0o755)
	_ = os.MkdirAll(filepath.Join(w.cfg.CacheDir, "go-mod"), 0o755)
	_ = os.MkdirAll(filepath.Join(w.cfg.CacheDir, "tmp"), 0o755)

	var args []string
	args = append(args, "build")
	ver := strings.TrimSpace(req.CaddyVersion)
	if ver != "" && ver != "latest" {
		if !strings.HasPrefix(ver, "v") && len(ver) < 7 && strings.Contains(ver, ".") {
			ver = "v" + ver
		}
		args = append(args, ver)
	}
	args = append(args, "--output", outBin)
	for _, p := range req.Plugins {
		spec := strings.TrimSpace(p.PackagePath)
		pv := strings.TrimSpace(p.Version)
		if pv != "" && pv != "latest" {
			spec = spec + "@" + pv
		}
		args = append(args, "--with", spec)
	}

	lw := &liveJobWriter{worker: w, jobID: req.JobID}
	_, _ = fmt.Fprintf(lw, "==> Executing: %s %s\n", w.cfg.XCaddyBin, strings.Join(args, " "))
	_, _ = fmt.Fprintf(lw, "==> Target: GOOS=%s GOARCH=%s CGO_ENABLED=0\n\n", req.TargetOS, req.TargetArch)

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()

	cmd := exec.CommandContext(ctx, w.cfg.XCaddyBin, args...)
	cmd.Dir = filepath.Join(w.cfg.CacheDir, "tmp")
	env := os.Environ()
	env = append(env,
		"GOOS="+req.TargetOS,
		"GOARCH="+req.TargetArch,
		"CGO_ENABLED=0",
		"GOCACHE="+filepath.Join(w.cfg.CacheDir, "go-build"),
		"GOMODCACHE="+filepath.Join(w.cfg.CacheDir, "go-mod"),
	)
	if w.cfg.GoProxy != "" {
		env = append(env, "GOPROXY="+w.cfg.GoProxy)
	}
	cmd.Env = env
	cmd.Stdout = lw
	cmd.Stderr = lw

	if err := cmd.Run(); err != nil {
		_, _ = fmt.Fprintf(lw, "\n[ERROR] xcaddy build failed: %v\n", err)
		w.finishFailed(req.JobID, fmt.Sprintf("xcaddy build failed: %v", err))
		return
	}

	_ = os.Chmod(outBin, 0o755)
	sum, sizeBytes, err := fileSHA256AndSize(outBin)
	if err != nil {
		w.finishFailed(req.JobID, fmt.Sprintf("compute sha256: %v", err))
		return
	}

	caddyVer := ver
	var modules []supervisor.ModuleInfo
	// If built for same OS/Arch as builder container (Linux in Docker), inspect exact version & modules directly!
	if req.TargetOS == runtime.GOOS && req.TargetArch == runtime.GOARCH {
		meta, err := supervisor.InspectBinary(ctx, outBin, req.JobID)
		if err != nil {
			w.finishFailed(req.JobID, fmt.Sprintf("built binary failed self-check: %v", err))
			return
		}
		caddyVer = meta.CaddyVersion
		modules = meta.Modules
	}

	_, _ = fmt.Fprintf(lw, "\n==> Build Succeeded!\n==> Caddy Version: %s\n==> SHA-256: %s\n==> Size: %d bytes\n",
		caddyVer, sum, sizeBytes)

	fin := time.Now().UTC()
	w.mu.Lock()
	st = w.jobs[req.JobID]
	st.Status = "succeeded"
	st.ArtifactPath = outBin
	st.SHA256 = sum
	st.SizeBytes = sizeBytes
	st.CaddyVersion = caddyVer
	st.Modules = modules
	st.FinishedAt = &fin
	metaBytes, _ := json.MarshalIndent(st, "", "  ")
	w.mu.Unlock()

	_ = os.WriteFile(filepath.Join(outDir, "metadata.json"), metaBytes, 0o644)
}

func (w *Worker) finishFailed(jobID, errMsg string) {
	fin := time.Now().UTC()
	w.mu.Lock()
	defer w.mu.Unlock()
	if st, ok := w.jobs[jobID]; ok {
		st.Status = "failed"
		st.Error = errMsg
		st.FinishedAt = &fin
	}
}

func fileSHA256AndSize(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", 0, err
	}
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), st.Size(), nil
}

// ErrJobInProgress is returned when deleting artifacts of a queued or running build.
var ErrJobInProgress = errors.New("build job is still in progress")

// DeleteArtifacts removes ArtifactsDir/<jobID> and forgets the in-memory job.
// Missing artifacts are not an error, so the call is idempotent.
func (w *Worker) DeleteArtifacts(jobID string) error {
	if !reJobID.MatchString(jobID) {
		return fmt.Errorf("invalid job ID: %q", jobID)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if st, ok := w.jobs[jobID]; ok && (st.Status == "queued" || st.Status == "running") {
		return ErrJobInProgress
	}
	if w.cfg.ArtifactsDir != "" {
		if err := os.RemoveAll(filepath.Join(w.cfg.ArtifactsDir, jobID)); err != nil {
			return fmt.Errorf("remove artifacts: %w", err)
		}
	}
	delete(w.jobs, jobID)
	return nil
}
