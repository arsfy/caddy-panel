package hostagent

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	ManagedSiteRoot  = "/srv/sites"
	externalSiteRoot = "/srv/site-mounts"
	panelSocket      = "/run/caddy-panel-agent/agent.sock"

	// DirectoryBrowseTimeout bounds validation and enumeration for one request.
	DirectoryBrowseTimeout = 5 * time.Second
	maxDirectoryBrowses    = 8
)

type Config struct {
	ComposeFiles  []string
	Project       string
	StateDir      string
	ContentRoot   string
	ExternalRoots []string
	// AllowAnyPath exposes the whole host filesystem ("/") for browsing and
	// read-only mounting, except system and credential locations.
	AllowAnyPath bool
}

type Root struct {
	Path    string `json:"path"`
	Managed bool   `json:"managed"`
	// Host marks the whole-filesystem root enabled by AllowAnyPath.
	Host bool `json:"host,omitempty"`
}

type Selection struct {
	Root string `json:"root"`
	Path string `json:"path"`
}

type Directories struct {
	Roots []Root   `json:"roots"`
	Names []string `json:"names"`
	// Selectable reports whether the listed directory itself may be chosen;
	// Reason explains why not.
	Selectable bool   `json:"selectable"`
	Reason     string `json:"reason,omitempty"`
	// ListingError is independent of whether the directory may be selected.
	ListingError string `json:"listingError,omitempty"`
}

type SiteDirectory struct {
	Site      string     `json:"site"`
	Selection *Selection `json:"selection,omitempty"`
}

type mount struct {
	Type     string `json:"type"`
	Source   string `json:"source"`
	Target   string `json:"target"`
	ReadOnly bool   `json:"read_only"`
	Bind     struct {
		CreateHostPath bool `json:"create_host_path"`
	} `json:"bind"`
}

type serviceOverride struct {
	Environment map[string]string `json:"environment,omitempty"`
	Volumes     []mount           `json:"volumes"`
}

type composeOverride struct {
	Services map[string]serviceOverride `json:"services"`
}

type Server struct {
	roots            []Root
	protected        []string // never mountable from the host root, nor any parent of them
	overridePath     string
	composeDir       string
	composeArgs      []string
	configMu         sync.Mutex
	override         composeOverride
	directoryBrowses chan struct{}
}

var siteName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}$`)

var errDirectoryBrowsingBusy = errors.New("host directory browsing is busy; try again")

// systemDirs cannot be mounted from the host root, nor can their parents.
var systemDirs = []string{
	"/proc", "/sys", "/dev", "/run", "/var/run", "/boot", "/etc",
	"/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/usr",
	"/var/lib/docker", "/var/lib/containerd",
}

// credentialDirs are refused anywhere in a selected path, or directly inside it.
var credentialDirs = []string{".ssh", ".gnupg", ".docker", ".kube", ".aws"}

// hiddenHostEntries are pseudo filesystems omitted when listing "/".
var hiddenHostEntries = map[string]bool{"proc": true, "sys": true, "dev": true}

func SocketPath(stateDir string) string {
	return filepath.Join(stateDir, "socket", "agent.sock")
}

func NewServer(cfg Config) (*Server, error) {
	if len(cfg.ComposeFiles) == 0 || cfg.Project == "" || !filepath.IsAbs(cfg.StateDir) {
		return nil, errors.New("compose files, project and absolute state directory are required")
	}

	server := &Server{
		overridePath:     filepath.Join(cfg.StateDir, "compose.content.json"),
		composeArgs:      []string{"compose", "--project-name", cfg.Project},
		directoryBrowses: make(chan struct{}, maxDirectoryBrowses),
	}
	for _, file := range cfg.ComposeFiles {
		absFile, err := filepath.Abs(file)
		if err != nil {
			return nil, err
		}
		if info, err := os.Stat(absFile); err != nil || !info.Mode().IsRegular() {
			return nil, fmt.Errorf("invalid Compose file %q", absFile)
		}
		if server.composeDir == "" {
			server.composeDir = filepath.Dir(absFile)
		}
		server.composeArgs = append(server.composeArgs, "-f", absFile)
	}
	server.composeArgs = append(server.composeArgs, "-f", server.overridePath)

	externalSeen := make(map[string]bool)
	for i, dir := range append([]string{cfg.ContentRoot}, cfg.ExternalRoots...) {
		if !filepath.IsAbs(dir) {
			return nil, fmt.Errorf("content root must be absolute: %q", dir)
		}
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return nil, err
		}
		info, err := os.Stat(resolved)
		if err != nil || !info.IsDir() || resolved == "/" {
			return nil, fmt.Errorf("invalid content root %q", resolved)
		}
		if containsPath(resolved, cfg.StateDir) || containsPath(cfg.StateDir, resolved) {
			return nil, fmt.Errorf("content root %q overlaps the agent state directory", resolved)
		}
		if externalSeen[resolved] {
			return nil, fmt.Errorf("duplicate content root %q", resolved)
		}
		externalSeen[resolved] = true
		server.roots = append(server.roots, Root{Path: resolved, Managed: i == 0})
	}

	if cfg.AllowAnyPath {
		server.roots = append(server.roots, Root{Path: "/", Host: true})
		// The panel's install directory holds .env and secrets/. Keep both the
		// literal and symlink-resolved forms (e.g. /etc -> /private/etc,
		// /lib -> /usr/lib) because selections are compared after resolution.
		for _, p := range append(append([]string(nil), systemDirs...), cfg.StateDir, server.composeDir) {
			server.protected = append(server.protected, p)
			if resolved, err := filepath.EvalSymlinks(p); err == nil && resolved != p {
				server.protected = append(server.protected, resolved)
			}
		}
	}

	if err := os.MkdirAll(filepath.Dir(SocketPath(cfg.StateDir)), 0700); err != nil {
		return nil, err
	}
	server.override = composeOverride{Services: map[string]serviceOverride{
		"caddy": {Volumes: []mount{bindMount(server.roots[0].Path, ManagedSiteRoot)}},
		"panel": {
			Environment: map[string]string{"PANEL_HOST_AGENT_SOCKET": panelSocket},
			Volumes:     []mount{bindMount(filepath.Dir(SocketPath(cfg.StateDir)), filepath.Dir(panelSocket))},
		},
	}}
	data, err := os.ReadFile(server.overridePath)
	if err == nil {
		var saved composeOverride
		if err := json.Unmarshal(data, &saved); err != nil {
			return nil, fmt.Errorf("read saved content mounts: %w", err)
		}
		caddy := server.override.Services["caddy"]
		for _, volume := range saved.Services["caddy"].Volumes {
			if strings.HasPrefix(volume.Target, externalSiteRoot+"/") {
				caddy.Volumes = append(caddy.Volumes, volume)
			}
		}
		server.override.Services["caddy"] = caddy
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := server.writeOverride(); err != nil {
		return nil, err
	}
	return server, nil
}

func containsPath(root, dir string) bool {
	rel, err := filepath.Rel(root, dir)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// hostSelectionError explains why a directory under the host root ("/") may not
// be mounted into Caddy, or returns nil when it may.
func (s *Server) hostSelectionError(source string) error {
	if source == "/" {
		return errors.New("the host root directory cannot be mounted; choose a subdirectory")
	}
	for _, p := range s.protected {
		if containsPath(p, source) {
			return fmt.Errorf("%s is a protected location and cannot be mounted", p)
		}
		if containsPath(source, p) {
			return fmt.Errorf("mounting %s would expose the protected location %s", source, p)
		}
	}
	for _, part := range strings.Split(source, string(filepath.Separator)) {
		for _, name := range credentialDirs {
			if part == name {
				return fmt.Errorf("credential directories (%s) cannot be mounted", name)
			}
		}
	}
	for _, name := range credentialDirs {
		if _, err := os.Lstat(filepath.Join(source, name)); err == nil {
			return fmt.Errorf("%s contains %s; choose a more specific subdirectory", source, name)
		}
	}
	return nil
}

func bindMount(source, target string) mount {
	// Compose interpolates dollar signs in values, including literal host paths.
	return mount{Type: "bind", Source: strings.ReplaceAll(source, "$", "$$"), Target: target, ReadOnly: true}
}

func (s *Server) writeOverride() error {
	data, err := json.MarshalIndent(s.override, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.overridePath), ".content-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.overridePath)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /directories", s.listDirectories)
	mux.HandleFunc("POST /site-directory", s.prepareSiteDirectory)
	return mux
}

func (s *Server) findRoot(rootPath string) (Root, bool) {
	for _, root := range s.roots {
		if root.Path == rootPath {
			return root, true
		}
	}
	return Root{}, false
}

func (s *Server) listDirectories(w http.ResponseWriter, req *http.Request) {
	query := req.URL.Query()
	rootPath := query.Get("root")
	if rootPath == "" {
		writeJSON(w, Directories{Roots: s.roots, Names: []string{}})
		return
	}
	root, allowed := s.findRoot(rootPath)
	relative := query.Get("path")
	if !allowed || !fs.ValidPath(relative) {
		http.Error(w, "invalid directory selection", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(req.Context(), DirectoryBrowseTimeout)
	defer cancel()
	directories, err := s.browseDirectory(ctx, root, relative, fs.ReadDir)
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		http.Error(w, "Unable to verify the directory within 5 seconds.", http.StatusGatewayTimeout)
	case errors.Is(err, errDirectoryBrowsingBusy):
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
	case err != nil:
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		writeJSON(w, directories)
	}
}

func (s *Server) browseDirectory(ctx context.Context, root Root, relative string, readDir func(fs.FS, string) ([]fs.DirEntry, error)) (Directories, error) {
	if err := ctx.Err(); err != nil {
		return Directories{}, err
	}
	select {
	case s.directoryBrowses <- struct{}{}:
	default:
		return Directories{}, errDirectoryBrowsingBusy
	}
	type selectionResult struct {
		directories Directories
		err         error
	}
	type listingResult struct {
		names []string
		err   error
	}
	selection := make(chan selectionResult, 1)
	listing := make(chan listingResult, 1)
	// A filesystem syscall can outlive the request. Keep its slot until the
	// worker exits so repeated timeouts cannot create unbounded workers.
	go func() {
		defer func() { <-s.directoryBrowses }()
		opened, err := os.OpenRoot(root.Path)
		if err != nil {
			selection <- selectionResult{err: err}
			return
		}
		defer opened.Close()
		info, err := opened.Stat(relative)
		if err != nil {
			selection <- selectionResult{err: err}
			return
		}
		if !info.IsDir() {
			selection <- selectionResult{err: errors.New("selected path is not a directory")}
			return
		}
		directories := Directories{Roots: s.roots, Names: []string{}, Selectable: true}
		if root.Host {
			source, err := filepath.EvalSymlinks(filepath.Join(root.Path, relative))
			if err == nil {
				err = s.hostSelectionError(source)
			}
			if err != nil {
				directories.Selectable = false
				directories.Reason = err.Error()
			}
		}
		selection <- selectionResult{directories: directories}
		if ctx.Err() != nil {
			return
		}
		children, err := readDir(opened.FS(), relative)
		names := []string{}
		for _, child := range children {
			if ctx.Err() != nil {
				return
			}
			if !child.IsDir() || (root.Host && relative == "." && hiddenHostEntries[child.Name()]) {
				continue
			}
			names = append(names, child.Name())
		}
		if ctx.Err() == nil {
			listing <- listingResult{names: names, err: err}
		}
	}()

	var directories Directories
	select {
	case result := <-selection:
		if result.err != nil {
			return Directories{}, result.err
		}
		directories = result.directories
	case <-ctx.Done():
		return Directories{}, ctx.Err()
	}
	select {
	case result := <-listing:
		if result.err == nil {
			directories.Names = result.names
		} else {
			directories.ListingError = fmt.Sprintf("Unable to list subdirectories: %v", result.err)
		}
	case <-ctx.Done():
		directories.ListingError = "Unable to list subdirectories within 5 seconds."
	}
	return directories, nil
}

func (s *Server) prepareSiteDirectory(w http.ResponseWriter, req *http.Request) {
	var input SiteDirectory
	err := json.NewDecoder(http.MaxBytesReader(w, req.Body, 65536)).Decode(&input)
	if err != nil || !siteName.MatchString(input.Site) || strings.Contains(input.Site, "..") {
		http.Error(w, "invalid site name or directory request", http.StatusBadRequest)
		return
	}

	if input.Selection == nil {
		opened, err := os.OpenRoot(s.roots[0].Path)
		if err == nil {
			defer opened.Close()
			err = opened.Mkdir(input.Site, 0755)
			if errors.Is(err, fs.ErrExist) {
				info, statErr := opened.Lstat(input.Site)
				err = statErr
				if err == nil && !info.IsDir() {
					err = fmt.Errorf("%q is not a directory", input.Site)
				}
			}
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, path.Join(ManagedSiteRoot, input.Site))
		return
	}

	root, allowed := s.findRoot(input.Selection.Root)
	if !allowed || !fs.ValidPath(input.Selection.Path) {
		http.Error(w, "invalid directory selection", http.StatusBadRequest)
		return
	}
	source, err := filepath.EvalSymlinks(filepath.Join(root.Path, input.Selection.Path))
	if err != nil || !containsPath(root.Path, source) {
		http.Error(w, "directory is unavailable inside the selected root", http.StatusBadRequest)
		return
	}
	info, err := os.Stat(source)
	if err != nil || !info.IsDir() {
		http.Error(w, "selected path is not a directory", http.StatusBadRequest)
		return
	}
	if root.Host {
		if err := s.hostSelectionError(source); err != nil {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}
	}
	if root.Managed {
		relative, _ := filepath.Rel(root.Path, source)
		writeJSON(w, path.Join(ManagedSiteRoot, relative))
		return
	}

	id := sha256.Sum256([]byte(source))
	target := path.Join(externalSiteRoot, fmt.Sprintf("%x", id[:16]))
	if err := s.addMount(context.WithoutCancel(req.Context()), bindMount(source, target)); err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, target)
}

func (s *Server) addMount(ctx context.Context, volume mount) error {
	s.configMu.Lock()
	defer s.configMu.Unlock()
	caddy := s.override.Services["caddy"]
	// Check the selected directories before Compose stops the current container.
	for _, candidate := range append(append([]mount(nil), caddy.Volumes...), volume) {
		source := strings.ReplaceAll(candidate.Source, "$$", "$")
		if info, err := os.Stat(source); err != nil || !info.IsDir() {
			return fmt.Errorf("content path is unavailable: %q", source)
		}
	}
	for _, existing := range caddy.Volumes {
		if existing == volume {
			// Reconcile a saved mount if the agent stopped between writing and applying it.
			return s.applyCompose(ctx)
		}
	}

	updated := serviceOverride{Volumes: append(append([]mount(nil), caddy.Volumes...), volume)}
	sort.Slice(updated.Volumes, func(i, j int) bool {
		return updated.Volumes[i].Target < updated.Volumes[j].Target
	})
	s.override.Services["caddy"] = updated
	if err := s.writeOverride(); err != nil {
		s.override.Services["caddy"] = caddy
		return err
	}
	if err := s.applyCompose(ctx); err != nil {
		s.override.Services["caddy"] = caddy
		if restoreErr := s.writeOverride(); restoreErr != nil {
			return errors.Join(err, fmt.Errorf("restore previous Compose override: %w", restoreErr))
		}
		if restoreErr := s.applyCompose(ctx); restoreErr != nil {
			return errors.Join(err, fmt.Errorf("restart Caddy with prior mounts: %w", restoreErr))
		}
		return err
	}
	return nil
}

func (s *Server) applyCompose(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()
	args := append(append([]string(nil), s.composeArgs...), "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "45", "caddy")
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Dir = s.composeDir
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("apply Caddy content mounts: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}
