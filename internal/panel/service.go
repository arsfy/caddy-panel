package panel

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"caddy-panel/internal/builder"
	"caddy-panel/internal/caddyfile"
	"caddy-panel/internal/db/gen/client"
	"caddy-panel/internal/db/gen/model"
	"caddy-panel/internal/db/gen/query"
	"caddy-panel/internal/hostagent"
	"caddy-panel/internal/lock"
	"caddy-panel/internal/registry"
	"caddy-panel/internal/supervisor"
)

var (
	ErrOperationLocked        = errors.New("operation locked")
	ErrStaleDraft             = errors.New("stale draft")
	ErrRestartConfirmRequired = errors.New("restart confirmation required")
	ErrValidationFailed       = errors.New("caddy validation failed")
	ErrNotFound               = errors.New("not found")
)

type APIError struct {
	HTTPStatus int                       `json:"-"`
	Code       string                    `json:"code"`
	Message    string                    `json:"message"`
	Lock       *lock.LockInfo            `json:"lock,omitempty"`
	Conflict   map[string]any            `json:"conflict,omitempty"`
	Validation *ValidationReport         `json:"validation,omitempty"`
	LogChanges []caddyfile.LogRollChange `json:"logRollChanges,omitempty"`
}

func (e *APIError) Error() string {
	return e.Message
}

type SnapshotFile struct {
	Path     string `json:"path"`
	Kind     string `json:"kind"` // "main" | "site"
	Content  string `json:"content"`
	Disabled bool   `json:"disabled"`
	SHA256   string `json:"sha256"`
}

type SiteSummary struct {
	Path       string   `json:"path"`
	Name       string   `json:"name"`
	Disabled   bool     `json:"disabled"`
	BlockCount int      `json:"blockCount"`
	Addresses  []string `json:"addresses"`
	Modified   bool     `json:"modified"`
	IsNew      bool     `json:"isNew"`
	ParseError string   `json:"parseError,omitempty"`
}

type DraftOverview struct {
	BaseRevision          int           `json:"baseRevision"`
	ActiveRevision        int           `json:"activeRevision"`
	IsStale               bool          `json:"isStale"`
	DraftVersion          int           `json:"draftVersion"`
	UpdatedBy             string        `json:"updatedBy"`
	UpdatedAt             time.Time     `json:"updatedAt"`
	HasUnpublishedChanges bool          `json:"hasUnpublishedChanges"`
	MainModified          bool          `json:"mainModified"`
	DeletedPaths          []string      `json:"deletedPaths,omitempty"`
	Sites                 []SiteSummary `json:"sites"`
}

type FileDetailResponse struct {
	Path           string                    `json:"path"`
	Kind           string                    `json:"kind"`
	Raw            string                    `json:"raw"`
	ActiveRaw      string                    `json:"activeRaw"`
	Disabled       bool                      `json:"disabled"`
	Modified       bool                      `json:"modified"`
	GlobalView     *caddyfile.GlobalFileView `json:"globalView,omitempty"`
	SiteView       *caddyfile.SiteFileView   `json:"siteView,omitempty"`
	ParseError     string                    `json:"parseError,omitempty"`
	DiffFromActive caddyfile.FileDiff        `json:"diffFromActive"`
	BaseRevision   int                       `json:"baseRevision"`
	ActiveRevision int                       `json:"activeRevision"`
	DraftVersion   int                       `json:"draftVersion"`
}

type PreviewPatchRequest struct {
	Path       string                    `json:"path"`
	BaseRaw    *string                   `json:"baseRaw,omitempty"`
	Raw        *string                   `json:"raw,omitempty"`
	SiteView   *caddyfile.SiteFileView   `json:"siteView,omitempty"`
	GlobalView *caddyfile.GlobalFileView `json:"globalView,omitempty"`
}

type PreviewPatchResponse struct {
	Path           string                    `json:"path"`
	Raw            string                    `json:"raw"`
	Disabled       bool                      `json:"disabled"`
	GlobalView     *caddyfile.GlobalFileView `json:"globalView,omitempty"`
	SiteView       *caddyfile.SiteFileView   `json:"siteView,omitempty"`
	DiffFromBefore caddyfile.FileDiff        `json:"diffFromBefore"`
	DiffFromActive caddyfile.FileDiff        `json:"diffFromActive"`
}

type DraftUpsertItem struct {
	Path       string                    `json:"path"`
	Raw        *string                   `json:"raw,omitempty"`
	SiteView   *caddyfile.SiteFileView   `json:"siteView,omitempty"`
	GlobalView *caddyfile.GlobalFileView `json:"globalView,omitempty"`
}

type SaveDraftRequest struct {
	BaseRevision int               `json:"baseRevision"`
	DraftVersion int               `json:"draftVersion"`
	Upserts      []DraftUpsertItem `json:"upserts,omitempty"`
	DeletePaths  []string          `json:"deletePaths,omitempty"`
}

type CreateSiteRequest struct {
	BaseRevision  int                  `json:"baseRevision"`
	DraftVersion  int                  `json:"draftVersion"`
	FileName      string               `json:"fileName"` // e.g. "example.com" or "example.com.caddy"
	CopyFromPath  string               `json:"copyFromPath,omitempty"`
	Addresses     []string             `json:"addresses,omitempty"`
	Mode          string               `json:"mode,omitempty"` // "proxy", "static", "spa", "redirect"
	Upstream      string               `json:"upstream,omitempty"`
	RootPath      string               `json:"rootPath,omitempty"`
	HostDirectory *hostagent.Selection `json:"hostDirectory,omitempty"`
	RedirectTo    string               `json:"redirectTo,omitempty"`
	// Proxy optionally describes the reverse_proxy directive for "proxy" mode
	// (upstreams, Host / header_up rules, transport options). When nil, a plain
	// reverse_proxy to Upstream is generated.
	Proxy *caddyfile.ReverseProxyView `json:"proxy,omitempty"`
}

type ValidationReport struct {
	Valid           bool                      `json:"valid"`
	Stage           string                    `json:"stage,omitempty"`
	Diagnostics     []caddyfile.Diagnostic    `json:"diagnostics,omitempty"`
	RawOutput       string                    `json:"rawOutput,omitempty"`
	AdaptedJSON     string                    `json:"adaptedJson,omitempty"`
	Diffs           []caddyfile.FileDiff      `json:"diffs"`
	HasChanges      bool                      `json:"hasChanges"`
	RequiresRestart bool                      `json:"requiresRestart"`
	LogRollChanges  []caddyfile.LogRollChange `json:"logRollChanges,omitempty"`
	CaddyVersion    string                    `json:"caddyVersion,omitempty"`
	BinarySHA256    string                    `json:"binarySha256,omitempty"`
}

type PublishRequest struct {
	BaseRevision   int    `json:"baseRevision"`
	DraftVersion   int    `json:"draftVersion"`
	Comment        string `json:"comment"`
	ConfirmRestart bool   `json:"confirmRestart"`
}

type RollbackRequest struct {
	Comment        string `json:"comment"`
	ConfirmRestart bool   `json:"confirmRestart"`
}

type StartBuildRequest struct {
	CaddyVersion string               `json:"caddyVersion"`
	Plugins      []builder.PluginSpec `json:"plugins"`
}

type ServiceConfig struct {
	DB            *client.Client
	Supervisor    *supervisor.Client
	Builder       *builder.Client
	Registry      *registry.Service
	HostAgent     *hostagent.Client
	OpLock        *lock.OperationLock
	SeedDir       string
	BundledBinary string
	ManagedBinDir string
	ArtifactsDir  string
	Logger        *slog.Logger
}

type Service struct {
	cfg    ServiceConfig
	db     *client.Client
	logger *slog.Logger
}

func NewService(cfg ServiceConfig) *Service {
	if cfg.OpLock == nil {
		cfg.OpLock = lock.NewOperationLock()
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Service{
		cfg:    cfg,
		db:     cfg.DB,
		logger: cfg.Logger,
	}
}

// Bootstrap initializes revision #1 and its draft from the seed configuration on first launch,
// and ensures the bundled base Caddy binary is registered in CaddyBinary.
func (s *Service) Bootstrap(ctx context.Context) error {
	// 1. Register base-default binary if not yet recorded
	if err := s.ensureBundledBinaryRecorded(ctx); err != nil {
		s.logger.Warn("register bundled binary warning", "error", err)
	}

	// 2. Check if any Revision exists
	revs, err := s.db.Revision.Query().Take(1).Do(ctx)
	if err != nil {
		return fmt.Errorf("check revisions: %w", err)
	}
	if len(revs) > 0 {
		return nil
	}

	// Load seed Caddyfile and sites/*.caddy
	seedFiles, err := readSeedWorkspace(s.cfg.SeedDir)
	if err != nil {
		return fmt.Errorf("read seed workspace %s: %w", s.cfg.SeedDir, err)
	}
	if len(seedFiles) == 0 {
		return fmt.Errorf("no Caddyfile found in seed directory %s", s.cfg.SeedDir)
	}

	// Validate or fetch runtime status from supervisor if reachable
	adaptedJSON := ""
	caddyVer := ""
	binSHA := ""
	if s.cfg.Supervisor != nil {
		var supFiles []supervisor.ConfigFile
		for _, f := range seedFiles {
			supFiles = append(supFiles, supervisor.ConfigFile{Path: f.Path, Content: f.Content})
		}
		if st, err := s.cfg.Supervisor.Status(ctx); err == nil {
			caddyVer = st.CaddyVersion
			binSHA = st.BinarySHA256
			if st.ActiveRevision == 0 {
				if ap, apErr := s.cfg.Supervisor.ApplyConfig(ctx, supervisor.ApplyConfigRequest{
					Revision:     1,
					Files:        supFiles,
					ForceRestart: true,
				}); apErr == nil && ap.OK {
					adaptedJSON = ap.AdaptedJSON
					caddyVer = ap.CaddyVersion
					binSHA = ap.BinarySHA256
				}
			} else if val, vErr := s.cfg.Supervisor.Validate(ctx, supervisor.ValidateRequest{Files: supFiles}); vErr == nil && val.Valid {
				adaptedJSON = val.AdaptedJSON
			}
		}
	}

	filesJSON, err := json.Marshal(seedFiles)
	if err != nil {
		return err
	}

	err = s.db.Tx(ctx, func(tx *client.Client) error {
		_, err := tx.Revision.Create().
			Set(
				query.Revision.RevisionNumber.Set(1),
				query.Revision.Source.Set("import"),
				query.Revision.Comment.Set(fmt.Sprintf("Initial import of Caddyfile and %d site configuration file(s)", len(seedFiles)-1)),
				query.Revision.FilesJson.Set(string(filesJSON)),
				query.Revision.AdaptedJson.Set(adaptedJSON),
				query.Revision.CaddyVersion.Set(caddyVer),
				query.Revision.BinarySha256.Set(binSHA),
				query.Revision.Restarted.Set(false),
				query.Revision.IsActive.Set(true),
				query.Revision.CreatedBy.Set("system"),
			).
			Do(ctx)
		if err != nil {
			return err
		}

		_, err = tx.DraftState.Create().
			Set(
				query.DraftState.Key.Set("workspace"),
				query.DraftState.BaseRevision.Set(1),
				query.DraftState.DraftVersion.Set(1),
				query.DraftState.UpdatedBy.Set("system"),
			).
			Do(ctx)
		if err != nil {
			return err
		}

		for idx, sf := range seedFiles {
			_, err := tx.DraftFile.Create().
				Set(
					query.DraftFile.Path.Set(sf.Path),
					query.DraftFile.Kind.Set(sf.Kind),
					query.DraftFile.Content.Set(sf.Content),
					query.DraftFile.Disabled.Set(sf.Disabled),
					query.DraftFile.SortOrder.Set(idx),
				).
				Do(ctx)
			if err != nil {
				return err
			}
		}

		_, err = tx.AuditLog.Create().
			Set(
				query.AuditLog.Action.Set("config.import"),
				query.AuditLog.Target.Set("workspace"),
				query.AuditLog.Status.Set("success"),
				query.AuditLog.Summary.Set(fmt.Sprintf("Imported main Caddyfile and %d site file(s)", len(seedFiles)-1)),
				query.AuditLog.Actor.Set("system"),
				query.AuditLog.IpAddress.Set("127.0.0.1"),
			).
			Do(ctx)
		return err
	})
	return err
}

func (s *Service) ensureBundledBinaryRecorded(ctx context.Context) error {
	existing, err := s.db.CaddyBinary.Query().
		Where(query.CaddyBinary.BinaryId.Equals("base-default")).
		Take(1).
		Do(ctx)
	if err != nil || len(existing) > 0 {
		return err
	}

	var meta *supervisor.BinaryMetadata
	managedPath := filepath.Join(s.cfg.ManagedBinDir, "base-default", "caddy")
	if s.cfg.Supervisor != nil {
		if st, err := s.cfg.Supervisor.Status(ctx); err == nil && st.BinaryPath != "" {
			if m, mErr := s.cfg.Supervisor.InspectBinary(ctx, st.BinaryPath, "base-default"); mErr == nil {
				meta = m
			}
		}
	}
	if meta == nil {
		cand := managedPath
		if _, err := os.Stat(cand); err != nil {
			cand = s.cfg.BundledBinary
		}
		if cand != "" {
			if m, err := supervisor.InspectBinary(ctx, cand, "base-default"); err == nil {
				meta = m
			}
		}
	}

	basePlugins := []builder.PluginSpec{
		{PackagePath: "github.com/fvbommel/caddy-combine-ip-ranges"},
		{PackagePath: "github.com/WeidiDeng/caddy-cloudflare-ip"},
	}
	pluginsBytes, _ := json.Marshal(basePlugins)

	caddyVer := "bundled"
	sha := ""
	sizeBytes := 0
	storagePath := managedPath
	var modulesBytes = []byte("[]")

	if meta != nil {
		caddyVer = meta.CaddyVersion
		sha = meta.SHA256
		sizeBytes = int(meta.SizeBytes)
		storagePath = meta.BinaryPath
		modulesBytes, _ = json.Marshal(meta.Modules)
	}

	activeBins, _ := s.db.CaddyBinary.Query().Where(query.CaddyBinary.IsActive.Equals(true)).Take(1).Do(ctx)
	isActive := len(activeBins) == 0

	_, err = s.db.CaddyBinary.Create().
		Set(
			query.CaddyBinary.BinaryId.Set("base-default"),
			query.CaddyBinary.CaddyVersion.Set(caddyVer),
			query.CaddyBinary.RequestedVersion.Set("bundled"),
			query.CaddyBinary.PluginsJson.Set(string(pluginsBytes)),
			query.CaddyBinary.ModulesJson.Set(string(modulesBytes)),
			query.CaddyBinary.Sha256.Set(sha),
			query.CaddyBinary.SizeBytes.Set(sizeBytes),
			query.CaddyBinary.StoragePath.Set(storagePath),
			query.CaddyBinary.Source.Set("bundled"),
			query.CaddyBinary.IsActive.Set(isActive),
		).
		Do(ctx)
	return err
}

func (s *Service) getActiveRevision(ctx context.Context) (*model.Revision, map[string]SnapshotFile, error) {
	revs, err := s.db.Revision.Query().
		Where(query.Revision.IsActive.Equals(true)).
		OrderBy(query.Revision.RevisionNumber.Desc()).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, nil, err
	}
	if len(revs) == 0 {
		return nil, nil, fmt.Errorf("no active revision found")
	}
	var snap []SnapshotFile
	_ = json.Unmarshal([]byte(revs[0].FilesJson), &snap)
	m := make(map[string]SnapshotFile, len(snap))
	for _, f := range snap {
		m[f.Path] = f
	}
	return &revs[0], m, nil
}

func (s *Service) getDraftState(ctx context.Context) (*model.DraftState, []model.DraftFile, error) {
	states, err := s.db.DraftState.Query().
		Where(query.DraftState.Key.Equals("workspace")).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, nil, err
	}
	if len(states) == 0 {
		return nil, nil, fmt.Errorf("workspace draft state not initialized")
	}
	files, err := s.db.DraftFile.Query().
		OrderBy(query.DraftFile.SortOrder.Asc()).
		OrderBy(query.DraftFile.Path.Asc()).
		Do(ctx)
	if err != nil {
		return nil, nil, err
	}
	return &states[0], files, nil
}

func (s *Service) GetDraftOverview(ctx context.Context) (*DraftOverview, error) {
	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	ds, draftFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	draftMap := make(map[string]model.DraftFile, len(draftFiles))
	sites := make([]SiteSummary, 0)
	mainModified := false
	hasChanges := false

	for _, df := range draftFiles {
		draftMap[df.Path] = df
		act, existed := activeMap[df.Path]
		modified := !existed || act.Content != df.Content
		if modified {
			hasChanges = true
		}
		if df.Kind == "main" || df.Path == "Caddyfile" {
			mainModified = modified
			continue
		}

		sum := SiteSummary{
			Path:      df.Path,
			Name:      strings.TrimSuffix(filepath.Base(df.Path), ".caddy"),
			Disabled:  df.Disabled,
			Addresses: []string{},
			Modified:  modified,
			IsNew:     !existed,
		}
		if sv, pErr := caddyfile.ParseSiteFile(df.Path, df.Content); pErr == nil {
			sum.Disabled = sv.Disabled
			sum.BlockCount = len(sv.Blocks)
			for _, b := range sv.Blocks {
				sum.Addresses = append(sum.Addresses, b.Addresses...)
			}
		} else {
			sum.ParseError = pErr.Error()
		}
		sites = append(sites, sum)
	}

	var deletedPaths []string
	for p := range activeMap {
		if _, ok := draftMap[p]; !ok {
			deletedPaths = append(deletedPaths, p)
			hasChanges = true
		}
	}
	sort.Strings(deletedPaths)

	sort.Slice(sites, func(i, j int) bool {
		return sites[i].Name < sites[j].Name
	})

	return &DraftOverview{
		BaseRevision:          ds.BaseRevision,
		ActiveRevision:        activeRev.RevisionNumber,
		IsStale:               ds.BaseRevision != activeRev.RevisionNumber,
		DraftVersion:          ds.DraftVersion,
		UpdatedBy:             ds.UpdatedBy,
		UpdatedAt:             ds.UpdatedAt,
		HasUnpublishedChanges: hasChanges,
		MainModified:          mainModified,
		DeletedPaths:          deletedPaths,
		Sites:                 sites,
	}, nil
}

func (s *Service) GetDraftFile(ctx context.Context, path string) (*FileDetailResponse, error) {
	path = normalizeConfigPath(path)
	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	ds, _, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := s.db.DraftFile.Query().
		Where(query.DraftFile.Path.Equals(path)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("File not found: %s", path)}
	}
	df := rows[0]
	activeRaw := ""
	if act, ok := activeMap[path]; ok {
		activeRaw = act.Content
	}

	resp := &FileDetailResponse{
		Path:           df.Path,
		Kind:           df.Kind,
		Raw:            df.Content,
		ActiveRaw:      activeRaw,
		Disabled:       df.Disabled,
		Modified:       activeRaw != df.Content,
		DiffFromActive: caddyfile.ComputeFileDiff(df.Path, activeRaw, df.Content, 3),
		BaseRevision:   ds.BaseRevision,
		ActiveRevision: activeRev.RevisionNumber,
		DraftVersion:   ds.DraftVersion,
	}

	if df.Kind == "main" || df.Path == "Caddyfile" {
		if gv, pErr := caddyfile.ParseGlobalFile(df.Content); pErr == nil {
			resp.GlobalView = gv
		} else {
			resp.ParseError = pErr.Error()
		}
	} else {
		if sv, pErr := caddyfile.ParseSiteFile(df.Path, df.Content); pErr == nil {
			resp.SiteView = sv
			resp.Disabled = sv.Disabled
		} else {
			resp.ParseError = pErr.Error()
		}
	}
	return resp, nil
}

func (s *Service) PreviewPatch(ctx context.Context, req PreviewPatchRequest) (*PreviewPatchResponse, error) {
	path := normalizeConfigPath(req.Path)
	_, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	activeRaw := ""
	if act, ok := activeMap[path]; ok {
		activeRaw = act.Content
	}

	baseRaw := ""
	if req.BaseRaw != nil {
		baseRaw = *req.BaseRaw
	} else {
		rows, _ := s.db.DraftFile.Query().Where(query.DraftFile.Path.Equals(path)).Take(1).Do(ctx)
		if len(rows) > 0 {
			baseRaw = rows[0].Content
		}
	}

	newRaw := baseRaw
	if req.Raw != nil {
		newRaw = *req.Raw
	} else if req.GlobalView != nil {
		patched, pErr := caddyfile.ApplyGlobalUpdate(baseRaw, *req.GlobalView)
		if pErr != nil {
			return nil, &APIError{HTTPStatus: 400, Code: "PATCH_ERROR", Message: pErr.Error()}
		}
		newRaw = patched
	} else if req.SiteView != nil {
		patched, pErr := caddyfile.ApplySiteUpdate(baseRaw, *req.SiteView)
		if pErr != nil {
			return nil, &APIError{HTTPStatus: 400, Code: "PATCH_ERROR", Message: pErr.Error()}
		}
		newRaw = patched
	}

	res := &PreviewPatchResponse{
		Path:           path,
		Raw:            newRaw,
		DiffFromBefore: caddyfile.ComputeFileDiff(path, baseRaw, newRaw, 3),
		DiffFromActive: caddyfile.ComputeFileDiff(path, activeRaw, newRaw, 3),
	}
	if path == "Caddyfile" {
		gv, pErr := caddyfile.ParseGlobalFile(newRaw)
		if pErr != nil {
			return nil, &APIError{HTTPStatus: 400, Code: "PARSE_ERROR", Message: pErr.Error()}
		}
		res.GlobalView = gv
	} else {
		sv, pErr := caddyfile.ParseSiteFile(path, newRaw)
		if pErr != nil {
			return nil, &APIError{HTTPStatus: 400, Code: "PARSE_ERROR", Message: pErr.Error()}
		}
		res.SiteView = sv
		res.Disabled = sv.Disabled
	}
	return res, nil
}

func (s *Service) SaveDraft(ctx context.Context, req SaveDraftRequest, actor, ip string) (*DraftOverview, error) {
	activeRev, _, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	ds, existingFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	if req.BaseRevision != ds.BaseRevision || req.DraftVersion != ds.DraftVersion || ds.BaseRevision != activeRev.RevisionNumber {
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "STALE_DRAFT",
			Message:    "Draft version or base revision is out of date (due to concurrent edits or a revision rollback); please refresh or sync before saving",
			Conflict: map[string]any{
				"expectedBaseRevision": ds.BaseRevision,
				"activeRevision":       activeRev.RevisionNumber,
				"currentDraftVersion":  ds.DraftVersion,
				"clientBaseRevision":   req.BaseRevision,
				"clientDraftVersion":   req.DraftVersion,
			},
		}
	}

	byPath := make(map[string]model.DraftFile, len(existingFiles))
	maxSort := 0
	for _, f := range existingFiles {
		byPath[f.Path] = f
		if f.SortOrder > maxSort {
			maxSort = f.SortOrder
		}
	}

	type preparedUpsert struct {
		path     string
		kind     string
		content  string
		disabled bool
	}
	var prepared []preparedUpsert
	for _, up := range req.Upserts {
		p := normalizeConfigPath(up.Path)
		if err := validateEditablePath(p); err != nil {
			return nil, &APIError{HTTPStatus: 400, Code: "INVALID_PATH", Message: err.Error()}
		}
		kind := "site"
		if p == "Caddyfile" {
			kind = "main"
		}
		prevRaw := ""
		if old, ok := byPath[p]; ok {
			prevRaw = old.Content
		}

		var content string
		if up.Raw != nil {
			content = *up.Raw
		} else if up.GlobalView != nil && kind == "main" {
			patched, pErr := caddyfile.ApplyGlobalUpdate(prevRaw, *up.GlobalView)
			if pErr != nil {
				return nil, &APIError{HTTPStatus: 400, Code: "PATCH_ERROR", Message: pErr.Error()}
			}
			content = patched
		} else if up.SiteView != nil && kind == "site" {
			patched, pErr := caddyfile.ApplySiteUpdate(prevRaw, *up.SiteView)
			if pErr != nil {
				return nil, &APIError{HTTPStatus: 400, Code: "PATCH_ERROR", Message: pErr.Error()}
			}
			content = patched
		} else {
			content = prevRaw
		}

		disabled := false
		if kind == "site" {
			disabled, _ = caddyfile.DetectDisabledSite(content)
		}
		prepared = append(prepared, preparedUpsert{
			path:     p,
			kind:     kind,
			content:  content,
			disabled: disabled,
		})
	}

	for _, dp := range req.DeletePaths {
		p := normalizeConfigPath(dp)
		if p == "Caddyfile" {
			return nil, &APIError{HTTPStatus: 400, Code: "FORBIDDEN_DELETE", Message: "Main Caddyfile cannot be deleted"}
		}
	}

	newVersion := ds.DraftVersion + 1
	err = s.db.Tx(ctx, func(tx *client.Client) error {
		for _, delPath := range req.DeletePaths {
			p := normalizeConfigPath(delPath)
			if _, err := tx.DraftFile.Delete().Where(query.DraftFile.Path.Equals(p)).DoMany(ctx); err != nil {
				return err
			}
		}

		for _, item := range prepared {
			if old, exists := byPath[item.path]; exists {
				_, err := tx.DraftFile.Update().
					Where(query.DraftFile.Id.Equals(old.Id)).
					Set(
						query.DraftFile.Content.Set(item.content),
						query.DraftFile.Disabled.Set(item.disabled),
					).
					Do(ctx)
				if err != nil {
					return err
				}
			} else {
				maxSort++
				_, err := tx.DraftFile.Create().
					Set(
						query.DraftFile.Path.Set(item.path),
						query.DraftFile.Kind.Set(item.kind),
						query.DraftFile.Content.Set(item.content),
						query.DraftFile.Disabled.Set(item.disabled),
						query.DraftFile.SortOrder.Set(maxSort),
					).
					Do(ctx)
				if err != nil {
					return err
				}
			}
		}

		_, err := tx.DraftState.Update().
			Where(query.DraftState.Id.Equals(ds.Id)).
			Set(
				query.DraftState.DraftVersion.Set(newVersion),
				query.DraftState.UpdatedBy.Set(actor),
			).
			Do(ctx)
		if err != nil {
			return err
		}

		_, _ = tx.AuditLog.Create().
			Set(
				query.AuditLog.Action.Set("draft.save"),
				query.AuditLog.Target.Set("workspace"),
				query.AuditLog.Status.Set("success"),
				query.AuditLog.Summary.Set(fmt.Sprintf("Saved draft v%d (updated %d file(s), deleted %d file(s))", newVersion, len(prepared), len(req.DeletePaths))),
				query.AuditLog.Actor.Set(actor),
				query.AuditLog.IpAddress.Set(ip),
			).
			Do(ctx)
		return nil
	})
	if err != nil {
		return nil, err
	}

	return s.GetDraftOverview(ctx)
}

func (s *Service) CreateOrDuplicateSite(ctx context.Context, req CreateSiteRequest, actor, ip string) (*FileDetailResponse, error) {
	name := strings.TrimSpace(req.FileName)
	name = strings.TrimPrefix(name, "sites/")
	if !strings.HasSuffix(name, ".caddy") {
		name = name + ".caddy"
	}
	targetPath := "sites/" + name
	if err := validateEditablePath(targetPath); err != nil {
		return nil, &APIError{HTTPStatus: 400, Code: "INVALID_PATH", Message: err.Error()}
	}

	existing, err := s.db.DraftFile.Query().Where(query.DraftFile.Path.Equals(targetPath)).Take(1).Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(existing) > 0 {
		return nil, &APIError{HTTPStatus: 409, Code: "SITE_EXISTS", Message: fmt.Sprintf("Site file already exists: %s", targetPath)}
	}

	fileSite := req.CopyFromPath == "" && (req.Mode == "static" || req.Mode == "spa")
	if req.HostDirectory != nil && (!fileSite || req.RootPath != "") {
		return nil, &APIError{HTTPStatus: 400, Code: "INVALID_HOST_DIRECTORY", Message: "Host directories apply only to static or SPA sites where the container path is managed by the host agent"}
	}
	baseName := strings.TrimSuffix(name, ".caddy")
	if req.HostDirectory != nil || (s.cfg.HostAgent != nil && fileSite && req.RootPath == "") {
		if s.cfg.HostAgent == nil {
			return nil, &APIError{HTTPStatus: 503, Code: "HOST_AGENT_UNAVAILABLE", Message: "Host agent is not configured"}
		}
		release, conflict := s.cfg.OpLock.TryAcquire("site-directory", actor, "")
		if release == nil {
			return nil, &APIError{HTTPStatus: 423, Code: "OPERATION_LOCKED", Message: "Please wait for the current operation to finish", Lock: conflict}
		}
		defer release()

		overview, err := s.GetDraftOverview(ctx)
		if err != nil {
			return nil, err
		}
		if overview.IsStale || overview.BaseRevision != req.BaseRevision || overview.DraftVersion != req.DraftVersion {
			return nil, &APIError{HTTPStatus: 409, Code: "STALE_DRAFT", Message: "Draft has been updated; please refresh before creating a site"}
		}

		// Keep the operation lock until the agent finishes a possible container recreation.
		opCtx := context.WithoutCancel(ctx)
		req.RootPath, err = s.cfg.HostAgent.Prepare(opCtx, hostagent.SiteDirectory{Site: baseName, Selection: req.HostDirectory})
		if err != nil {
			s.recordAudit(opCtx, "site.directory", targetPath, "failed", err.Error(), actor, ip)
			return nil, hostDirectoryError(err)
		}
		s.recordAudit(opCtx, "site.directory", targetPath, "success", req.RootPath, actor, ip)
	}

	var content string
	if req.CopyFromPath != "" {
		srcPath := normalizeConfigPath(req.CopyFromPath)
		srcRows, err := s.db.DraftFile.Query().Where(query.DraftFile.Path.Equals(srcPath)).Take(1).Do(ctx)
		if err != nil || len(srcRows) == 0 {
			return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Source site file not found: %s", srcPath)}
		}
		content = srcRows[0].Content
		if len(req.Addresses) > 0 {
			if sv, pErr := caddyfile.ParseSiteFile(srcPath, content); pErr == nil && len(sv.Blocks) > 0 {
				sv.Blocks[0].Addresses = req.Addresses
				if sv.Blocks[0].CommonLog.Enabled {
					sv.Blocks[0].CommonLog.LogName = strings.TrimSuffix(name, ".caddy")
				}
				if patched, err := caddyfile.ApplySiteUpdate(content, *sv); err == nil {
					content = patched
				}
			}
		}
	} else {
		addrs := req.Addresses
		if len(addrs) == 0 {
			addrs = []string{"http://" + baseName}
		}
		content = buildNewSiteTemplate(baseName, addrs, req.Mode, req.Upstream, req.RootPath, req.RedirectTo, req.Proxy)
	}

	_, err = s.SaveDraft(ctx, SaveDraftRequest{
		BaseRevision: req.BaseRevision,
		DraftVersion: req.DraftVersion,
		Upserts: []DraftUpsertItem{{
			Path: targetPath,
			Raw:  &content,
		}},
	}, actor, ip)
	if err != nil {
		return nil, err
	}
	return s.GetDraftFile(ctx, targetPath)
}

func buildNewSiteTemplate(logName string, addrs []string, mode, upstream, rootPath, redirTo string, proxy *caddyfile.ReverseProxyView) string {
	var sb strings.Builder
	sb.WriteString(strings.Join(addrs, ", "))
	sb.WriteString(" {\n")
	sb.WriteString("\timport common ")
	sb.WriteString(logName)
	sb.WriteString("\n\n")
	switch mode {
	case "static", "spa":
		if rootPath == "" {
			rootPath = hostagent.ManagedSiteRoot + "/" + logName
		}
		sb.WriteString("\troot * ")
		sb.WriteString(caddyfile.FormatArg(rootPath, ""))
		sb.WriteString("\n")
		sb.WriteString("\timport deny_sensitive\n\n")
		sb.WriteString("\thandle {\n")
		if mode == "spa" {
			sb.WriteString("\t\ttry_files {path} /index.html\n")
		}
		sb.WriteString("\t\timport fs\n\t}\n")
	case "redirect":
		to := redirTo
		if to == "" {
			to = "https://example.com"
		}
		sb.WriteString("\tredir ")
		sb.WriteString(to)
		sb.WriteString(" 302\n")
	default: // "proxy"
		rp := sanitizeNewSiteProxy(proxy, upstream)
		sb.WriteString("\thandle {\n\t\t")
		sb.WriteString(caddyfile.RenderReverseProxy("", rp, "\t\t"))
		sb.WriteString("\n\t}\n")
	}
	sb.WriteString("}\n")
	return sb.String()
}

// Defaults applied to new reverse-proxy sites when the client sends no explicit
// proxy spec: forward the real client IP (resolved through trusted_proxies),
// flush immediately for SSE / streaming, and keep WebSocket connections open
// across config reloads.
const (
	defaultProxyFlushInterval    = "-1"
	defaultProxyStreamCloseDelay = "5m"
)

func defaultProxyHeadersUp() []caddyfile.HeaderOp {
	return []caddyfile.HeaderOp{
		{Op: "set", Field: "X-Real-IP", Value: "{client_ip}"},
		{Op: "set", Field: "X-Forwarded-For", Value: "{client_ip}"},
	}
}

// sanitizeNewSiteProxy normalizes a client-supplied reverse_proxy spec for a
// brand-new site: it drops AST ids and raw passthrough text, removes empty
// header rules, and falls back to the single upstream (or 127.0.0.1:8080).
// A nil spec yields the recommended defaults (client IP, SSE, WebSocket).
func sanitizeNewSiteProxy(in *caddyfile.ReverseProxyView, upstream string) caddyfile.ReverseProxyView {
	var rp caddyfile.ReverseProxyView
	if in == nil {
		rp.HeadersUp = defaultProxyHeadersUp()
		rp.FlushInterval = defaultProxyFlushInterval
		rp.StreamCloseDelay = defaultProxyStreamCloseDelay
	} else {
		for _, u := range in.Upstreams {
			if u = strings.TrimSpace(u); u != "" {
				rp.Upstreams = append(rp.Upstreams, u)
			}
		}
		for _, imp := range in.Imports {
			if name := strings.TrimSpace(imp.Name); name != "" {
				rp.Imports = append(rp.Imports, caddyfile.SnippetCallView{Name: name, Args: imp.Args})
			}
		}
		cleanOps := func(ops []caddyfile.HeaderOp) []caddyfile.HeaderOp {
			var out []caddyfile.HeaderOp
			for _, op := range ops {
				field := strings.TrimSpace(op.Field)
				if field == "" {
					continue
				}
				switch op.Op {
				case "set", "add", "delete":
				default:
					op.Op = "set"
				}
				out = append(out, caddyfile.HeaderOp{Op: op.Op, Field: field, Value: op.Value})
			}
			return out
		}
		rp.HeadersUp = cleanOps(in.HeadersUp)
		rp.HeadersDown = cleanOps(in.HeadersDown)
		rp.FlushInterval = strings.TrimSpace(in.FlushInterval)
		rp.StreamCloseDelay = strings.TrimSpace(in.StreamCloseDelay)
		if t := in.Transport; t != nil {
			tr := caddyfile.ProxyTransportView{
				DialTimeout:           strings.TrimSpace(t.DialTimeout),
				ReadTimeout:           strings.TrimSpace(t.ReadTimeout),
				WriteTimeout:          strings.TrimSpace(t.WriteTimeout),
				TLS:                   t.TLS,
				TLSServerName:         strings.TrimSpace(t.TLSServerName),
				TLSInsecureSkipVerify: t.TLSInsecureSkipVerify,
			}
			if tr != (caddyfile.ProxyTransportView{}) {
				rp.Transport = &tr
			}
		}
	}
	if len(rp.Upstreams) == 0 {
		up := strings.TrimSpace(upstream)
		if up == "" {
			up = "127.0.0.1:8080"
		}
		rp.Upstreams = strings.Fields(up)
	}
	return rp
}

func (s *Service) ResetDraft(ctx context.Context, actor, ip string) (*DraftOverview, error) {
	activeRev, _, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	var snap []SnapshotFile
	if err := json.Unmarshal([]byte(activeRev.FilesJson), &snap); err != nil {
		return nil, err
	}
	ds, _, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	err = s.db.Tx(ctx, func(tx *client.Client) error {
		if _, err := tx.DraftFile.Delete().DoMany(ctx); err != nil {
			return err
		}
		for idx, sf := range snap {
			_, err := tx.DraftFile.Create().
				Set(
					query.DraftFile.Path.Set(sf.Path),
					query.DraftFile.Kind.Set(sf.Kind),
					query.DraftFile.Content.Set(sf.Content),
					query.DraftFile.Disabled.Set(sf.Disabled),
					query.DraftFile.SortOrder.Set(idx),
				).
				Do(ctx)
			if err != nil {
				return err
			}
		}
		_, err := tx.DraftState.Update().
			Where(query.DraftState.Id.Equals(ds.Id)).
			Set(
				query.DraftState.BaseRevision.Set(activeRev.RevisionNumber),
				query.DraftState.DraftVersion.Set(ds.DraftVersion+1),
				query.DraftState.UpdatedBy.Set(actor),
			).
			Do(ctx)
		if err != nil {
			return err
		}
		_, _ = tx.AuditLog.Create().
			Set(
				query.AuditLog.Action.Set("draft.reset"),
				query.AuditLog.Target.Set("workspace"),
				query.AuditLog.Status.Set("success"),
				query.AuditLog.Summary.Set(fmt.Sprintf("Reset draft to active revision #%d", activeRev.RevisionNumber)),
				query.AuditLog.Actor.Set(actor),
				query.AuditLog.IpAddress.Set(ip),
			).
			Do(ctx)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetDraftOverview(ctx)
}

func (s *Service) ValidateDraft(ctx context.Context) (*ValidationReport, error) {
	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	_, draftFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	return s.validateFileSet(ctx, activeRev, activeMap, draftFilesToSnapshot(draftFiles))
}

func (s *Service) validateFileSet(
	ctx context.Context,
	activeRev *model.Revision,
	activeMap map[string]SnapshotFile,
	candidateFiles []SnapshotFile,
) (*ValidationReport, error) {
	diffs, hasChanges := computeWorkspaceDiffs(activeMap, candidateFiles)
	report := &ValidationReport{
		Diffs:      diffs,
		HasChanges: hasChanges,
	}

	if s.cfg.Supervisor == nil {
		// Fallback AST-only validation if supervisor is nil in isolated unit test
		for _, cf := range candidateFiles {
			if _, err := caddyfile.Parse(cf.Content); err != nil {
				report.Valid = false
				report.Stage = "parse"
				report.RawOutput = err.Error()
				report.Diagnostics = []caddyfile.Diagnostic{{
					File:    cf.Path,
					Message: err.Error(),
					Raw:     err.Error(),
				}}
				return report, nil
			}
		}
		report.Valid = true
		return report, nil
	}

	supFiles := make([]supervisor.ConfigFile, len(candidateFiles))
	for i, cf := range candidateFiles {
		supFiles[i] = supervisor.ConfigFile{
			Path:    cf.Path,
			Content: cf.Content,
		}
	}

	valRes, err := s.cfg.Supervisor.Validate(ctx, supervisor.ValidateRequest{Files: supFiles})
	if err != nil {
		return nil, fmt.Errorf("supervisor validate call failed: %w", err)
	}
	report.Valid = valRes.Valid
	report.Stage = valRes.Stage
	report.Diagnostics = valRes.Diagnostics
	report.RawOutput = valRes.RawOutput
	report.AdaptedJSON = valRes.AdaptedJSON
	report.CaddyVersion = valRes.CaddyVersion
	report.BinarySHA256 = valRes.BinarySHA256

	if valRes.Valid && activeRev != nil && activeRev.AdaptedJson != "" {
		logChanges := caddyfile.DetectLogRollChanges(activeRev.AdaptedJson, valRes.AdaptedJSON)
		if len(logChanges) > 0 {
			report.RequiresRestart = true
			report.LogRollChanges = logChanges
		}
	}
	return report, nil
}

func (s *Service) Publish(ctx context.Context, req PublishRequest, actor, ip string) (*model.Revision, error) {
	release, conflict := s.cfg.OpLock.TryAcquire("publish", actor, "")
	if conflict != nil {
		s.recordAudit(ctx, "config.publish", "workspace", "conflict", "Publish rejected: mutually exclusive operation in progress", actor, ip)
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "OPERATION_LOCKED",
			Message:    fmt.Sprintf("Operation %s is currently in progress; please wait until it completes", conflict.Operation),
			Lock:       conflict,
		}
	}
	defer release()

	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	ds, draftFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}

	if req.BaseRevision != activeRev.RevisionNumber || ds.BaseRevision != activeRev.RevisionNumber || req.DraftVersion != ds.DraftVersion {
		s.recordAudit(ctx, "config.publish", "workspace", "conflict", "Publish rejected: draft base revision is stale", actor, ip)
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "STALE_DRAFT",
			Message:    "Draft is based on an outdated revision or was modified by another session; please resolve conflicts before publishing",
			Conflict: map[string]any{
				"activeRevision":      activeRev.RevisionNumber,
				"draftBaseRevision":   ds.BaseRevision,
				"currentDraftVersion": ds.DraftVersion,
				"clientBaseRevision":  req.BaseRevision,
				"clientDraftVersion":  req.DraftVersion,
			},
		}
	}

	candidateSnap := draftFilesToSnapshot(draftFiles)
	valReport, err := s.validateFileSet(ctx, activeRev, activeMap, candidateSnap)
	if err != nil {
		return nil, err
	}
	if !valReport.Valid {
		msg := "Configuration failed Caddy adapt/validate check"
		if len(valReport.Diagnostics) > 0 {
			msg = valReport.Diagnostics[0].Message
		}
		s.recordAudit(ctx, "config.publish", "workspace", "failed", msg, actor, ip)
		return nil, &APIError{
			HTTPStatus: 422,
			Code:       "VALIDATION_FAILED",
			Message:    msg,
			Validation: valReport,
		}
	}

	if valReport.RequiresRestart && !req.ConfirmRestart {
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "RESTART_CONFIRMATION_REQUIRED",
			Message:    "Log rotation parameters changed for an existing log file path; please confirm restarting the Caddy subprocess to continue publishing",
			Validation: valReport,
			LogChanges: valReport.LogRollChanges,
		}
	}

	// Find next revision number
	latestRevs, err := s.db.Revision.Query().
		OrderBy(query.Revision.RevisionNumber.Desc()).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	nextRevNum := 1
	if len(latestRevs) > 0 {
		nextRevNum = latestRevs[0].RevisionNumber + 1
	}

	restarted := false
	adaptedJSON := valReport.AdaptedJSON
	caddyVer := valReport.CaddyVersion
	binSHA := valReport.BinarySHA256

	if s.cfg.Supervisor != nil {
		supFiles := make([]supervisor.ConfigFile, len(candidateSnap))
		for i, cf := range candidateSnap {
			supFiles[i] = supervisor.ConfigFile{Path: cf.Path, Content: cf.Content}
		}
		applyRes, err := s.cfg.Supervisor.ApplyConfig(ctx, supervisor.ApplyConfigRequest{
			Revision:     nextRevNum,
			Files:        supFiles,
			ForceRestart: valReport.RequiresRestart && req.ConfirmRestart,
		})
		if err != nil {
			s.recordAudit(ctx, "config.publish", "workspace", "failed", err.Error(), actor, ip)
			return nil, &APIError{HTTPStatus: 502, Code: "APPLY_FAILED", Message: err.Error()}
		}
		if !applyRes.OK {
			s.recordAudit(ctx, "config.publish", "workspace", "failed", applyRes.Error, actor, ip)
			return nil, &APIError{
				HTTPStatus: 500,
				Code:       "APPLY_FAILED",
				Message:    applyRes.Error,
				Validation: &ValidationReport{Diagnostics: applyRes.Diagnostics},
			}
		}
		restarted = applyRes.Restarted
		adaptedJSON = applyRes.AdaptedJSON
		caddyVer = applyRes.CaddyVersion
		binSHA = applyRes.BinarySHA256
	}

	snapJSON, _ := json.Marshal(candidateSnap)
	comment := strings.TrimSpace(req.Comment)
	if comment == "" {
		comment = fmt.Sprintf("Published configuration revision #%d", nextRevNum)
	}

	var createdRev *model.Revision
	err = s.db.Tx(ctx, func(tx *client.Client) error {
		_, err := tx.Revision.Update().
			Where(query.Revision.IsActive.Equals(true)).
			Set(query.Revision.IsActive.Set(false)).
			DoMany(ctx)
		if err != nil {
			return err
		}

		_, err = tx.Revision.Create().
			Set(
				query.Revision.RevisionNumber.Set(nextRevNum),
				query.Revision.Source.Set("publish"),
				query.Revision.Comment.Set(comment),
				query.Revision.FilesJson.Set(string(snapJSON)),
				query.Revision.AdaptedJson.Set(adaptedJSON),
				query.Revision.CaddyVersion.Set(caddyVer),
				query.Revision.BinarySha256.Set(binSHA),
				query.Revision.Restarted.Set(restarted),
				query.Revision.IsActive.Set(true),
				query.Revision.CreatedBy.Set(actor),
			).
			Do(ctx)
		if err != nil {
			return err
		}
		rev, err := tx.Revision.FindUnique(ctx, query.Revision.RevisionNumber.Equals(nextRevNum))
		if err != nil {
			return err
		}
		createdRev = rev

		_, err = tx.DraftState.Update().
			Where(query.DraftState.Id.Equals(ds.Id)).
			Set(
				query.DraftState.BaseRevision.Set(nextRevNum),
				query.DraftState.DraftVersion.Set(ds.DraftVersion+1),
				query.DraftState.UpdatedBy.Set(actor),
			).
			Do(ctx)
		if err != nil {
			return err
		}

		_, err = tx.AuditLog.Create().
			Set(
				query.AuditLog.Action.Set("config.publish"),
				query.AuditLog.Target.Set(fmt.Sprintf("rev-%d", nextRevNum)),
				query.AuditLog.Status.Set("success"),
				query.AuditLog.Summary.Set(comment),
				query.AuditLog.Actor.Set(actor),
				query.AuditLog.IpAddress.Set(ip),
			).
			Do(ctx)
		return err
	})
	if err != nil {
		return nil, err
	}
	return createdRev, nil
}

func (s *Service) ListRevisions(ctx context.Context) ([]model.Revision, error) {
	return s.db.Revision.Query().
		OrderBy(query.Revision.RevisionNumber.Desc()).
		Take(100).
		Do(ctx)
}

func (s *Service) GetRevisionDetail(ctx context.Context, revNum int) (map[string]any, error) {
	rows, err := s.db.Revision.Query().
		Where(query.Revision.RevisionNumber.Equals(revNum)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Revision #%d not found", revNum)}
	}
	target := rows[0]
	var targetFiles []SnapshotFile
	_ = json.Unmarshal([]byte(target.FilesJson), &targetFiles)

	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}
	diffs, hasChanges := computeWorkspaceDiffs(activeMap, targetFiles)

	var logChanges []caddyfile.LogRollChange
	if activeRev.AdaptedJson != "" && target.AdaptedJson != "" {
		logChanges = caddyfile.DetectLogRollChanges(activeRev.AdaptedJson, target.AdaptedJson)
	}

	return map[string]any{
		"revision":        target,
		"files":           targetFiles,
		"diffsFromActive": diffs,
		"hasChanges":      hasChanges,
		"requiresRestart": len(logChanges) > 0,
		"logRollChanges":  logChanges,
	}, nil
}

func (s *Service) Rollback(ctx context.Context, targetRevNum int, req RollbackRequest, actor, ip string) (*model.Revision, error) {
	release, conflict := s.cfg.OpLock.TryAcquire("rollback", actor, "")
	if conflict != nil {
		s.recordAudit(ctx, "config.rollback", fmt.Sprintf("rev-%d", targetRevNum), "conflict", "Rollback rejected: operation lock is busy", actor, ip)
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "OPERATION_LOCKED",
			Message:    fmt.Sprintf("Operation %s is currently in progress; please wait until it completes", conflict.Operation),
			Lock:       conflict,
		}
	}
	defer release()

	rows, err := s.db.Revision.Query().
		Where(query.Revision.RevisionNumber.Equals(targetRevNum)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Target revision #%d not found", targetRevNum)}
	}
	targetRev := rows[0]
	var targetFiles []SnapshotFile
	if err := json.Unmarshal([]byte(targetRev.FilesJson), &targetFiles); err != nil {
		return nil, err
	}

	activeRev, activeMap, err := s.getActiveRevision(ctx)
	if err != nil {
		return nil, err
	}

	valReport, err := s.validateFileSet(ctx, activeRev, activeMap, targetFiles)
	if err != nil {
		return nil, err
	}
	if !valReport.Valid {
		return nil, &APIError{
			HTTPStatus: 422,
			Code:       "VALIDATION_FAILED",
			Message:    "Historical revision failed validation against the active Caddy binary",
			Validation: valReport,
		}
	}
	if valReport.RequiresRestart && !req.ConfirmRestart {
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "RESTART_CONFIRMATION_REQUIRED",
			Message:    "Rollback changes log rotation parameters for an existing log file path; please confirm restarting the Caddy subprocess",
			Validation: valReport,
			LogChanges: valReport.LogRollChanges,
		}
	}

	latestRevs, err := s.db.Revision.Query().OrderBy(query.Revision.RevisionNumber.Desc()).Take(1).Do(ctx)
	if err != nil {
		return nil, err
	}
	nextRevNum := latestRevs[0].RevisionNumber + 1

	restarted := false
	adaptedJSON := valReport.AdaptedJSON
	caddyVer := valReport.CaddyVersion
	binSHA := valReport.BinarySHA256

	if s.cfg.Supervisor != nil {
		supFiles := make([]supervisor.ConfigFile, len(targetFiles))
		for i, tf := range targetFiles {
			supFiles[i] = supervisor.ConfigFile{Path: tf.Path, Content: tf.Content}
		}
		applyRes, err := s.cfg.Supervisor.ApplyConfig(ctx, supervisor.ApplyConfigRequest{
			Revision:     nextRevNum,
			Files:        supFiles,
			ForceRestart: valReport.RequiresRestart && req.ConfirmRestart,
		})
		if err != nil || !applyRes.OK {
			errMsg := ""
			if err != nil {
				errMsg = err.Error()
			} else {
				errMsg = applyRes.Error
			}
			s.recordAudit(ctx, "config.rollback", fmt.Sprintf("rev-%d", targetRevNum), "failed", errMsg, actor, ip)
			return nil, &APIError{HTTPStatus: 500, Code: "APPLY_FAILED", Message: errMsg}
		}
		restarted = applyRes.Restarted
		adaptedJSON = applyRes.AdaptedJSON
		caddyVer = applyRes.CaddyVersion
		binSHA = applyRes.BinarySHA256
	}

	// Check whether current draft had unsaved changes relative to previous active revision
	ds, draftFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, err
	}
	_, draftHadLocalEdits := computeWorkspaceDiffs(activeMap, draftFilesToSnapshot(draftFiles))

	comment := strings.TrimSpace(req.Comment)
	if comment == "" {
		comment = fmt.Sprintf("Rolled back to revision #%d", targetRevNum)
	}

	var createdRev *model.Revision
	err = s.db.Tx(ctx, func(tx *client.Client) error {
		_, err := tx.Revision.Update().
			Where(query.Revision.IsActive.Equals(true)).
			Set(query.Revision.IsActive.Set(false)).
			DoMany(ctx)
		if err != nil {
			return err
		}

		_, err = tx.Revision.Create().
			Set(
				query.Revision.RevisionNumber.Set(nextRevNum),
				query.Revision.Source.Set("rollback"),
				query.Revision.Comment.Set(comment),
				query.Revision.FilesJson.Set(targetRev.FilesJson),
				query.Revision.AdaptedJson.Set(adaptedJSON),
				query.Revision.CaddyVersion.Set(caddyVer),
				query.Revision.BinarySha256.Set(binSHA),
				query.Revision.Restarted.Set(restarted),
				query.Revision.IsActive.Set(true),
				query.Revision.RollbackFrom.Set(targetRevNum),
				query.Revision.CreatedBy.Set(actor),
			).
			Do(ctx)
		if err != nil {
			return err
		}
		rev, err := tx.Revision.FindUnique(ctx, query.Revision.RevisionNumber.Equals(nextRevNum))
		if err != nil {
			return err
		}
		createdRev = rev

		// If draft was clean, fast-forward draft to rolled-back snapshot;
		// if draft had unsaved edits, preserve them on old BaseRevision so stale-draft protection fires cleanly!
		if !draftHadLocalEdits {
			if _, err := tx.DraftFile.Delete().DoMany(ctx); err != nil {
				return err
			}
			for idx, sf := range targetFiles {
				if _, err := tx.DraftFile.Create().
					Set(
						query.DraftFile.Path.Set(sf.Path),
						query.DraftFile.Kind.Set(sf.Kind),
						query.DraftFile.Content.Set(sf.Content),
						query.DraftFile.Disabled.Set(sf.Disabled),
						query.DraftFile.SortOrder.Set(idx),
					).
					Do(ctx); err != nil {
					return err
				}
			}
			if _, err := tx.DraftState.Update().
				Where(query.DraftState.Id.Equals(ds.Id)).
				Set(
					query.DraftState.BaseRevision.Set(nextRevNum),
					query.DraftState.DraftVersion.Set(ds.DraftVersion+1),
					query.DraftState.UpdatedBy.Set(actor),
				).
				Do(ctx); err != nil {
				return err
			}
		}

		_, err = tx.AuditLog.Create().
			Set(
				query.AuditLog.Action.Set("config.rollback"),
				query.AuditLog.Target.Set(fmt.Sprintf("rev-%d->rev-%d", targetRevNum, nextRevNum)),
				query.AuditLog.Status.Set("success"),
				query.AuditLog.Summary.Set(comment),
				query.AuditLog.Actor.Set(actor),
				query.AuditLog.IpAddress.Set(ip),
			).
			Do(ctx)
		return err
	})
	if err != nil {
		return nil, err
	}
	return createdRev, nil
}

// --- Plugin Registry, Async xcaddy Build & Binary Switching ---

func (s *Service) SearchPlugins(ctx context.Context, q string, refresh bool) (*registry.SearchResult, error) {
	return s.cfg.Registry.Search(ctx, q, refresh)
}

func (s *Service) StartPluginBuild(ctx context.Context, req StartBuildRequest, actor, ip string) (*model.AsyncTask, error) {
	if s.cfg.Builder == nil {
		return nil, &APIError{HTTPStatus: 503, Code: "BUILDER_UNAVAILABLE", Message: "Isolated builder service is not configured"}
	}
	taskID := "build-" + shortID()
	buildReq := builder.BuildRequest{
		JobID:        taskID,
		CaddyVersion: strings.TrimSpace(req.CaddyVersion),
		Plugins:      req.Plugins,
	}
	if err := builder.ValidateBuildRequest(buildReq); err != nil {
		return nil, &APIError{HTTPStatus: 400, Code: "INVALID_BUILD_PARAMS", Message: err.Error()}
	}

	paramsJSON, _ := json.Marshal(buildReq)
	now := time.Now().UTC()
	_, err := s.db.AsyncTask.Create().
		Set(
			query.AsyncTask.TaskId.Set(taskID),
			query.AsyncTask.TaskType.Set("build"),
			query.AsyncTask.Status.Set("running"),
			query.AsyncTask.ParamsJson.Set(string(paramsJSON)),
			query.AsyncTask.LogText.Set("Submitting build job to isolated xcaddy builder container...\n"),
			query.AsyncTask.StartedAt.Set(now),
			query.AsyncTask.CreatedBy.Set(actor),
		).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	task, err := s.db.AsyncTask.FindUnique(ctx, query.AsyncTask.TaskId.Equals(taskID))
	if err != nil {
		return nil, err
	}

	s.recordAudit(ctx, "plugin.build", taskID, "success",
		fmt.Sprintf("Started Caddy build job (version %s, %d plugin(s))", defaultStr(buildReq.CaddyVersion, "latest"), len(buildReq.Plugins)),
		actor, ip)

	go s.pollBuildJob(taskID, buildReq)
	return task, nil
}

func (s *Service) pollBuildJob(taskID string, buildReq builder.BuildRequest) {
	ctx := context.Background()
	if _, err := s.cfg.Builder.Submit(ctx, buildReq); err != nil {
		fin := time.Now().UTC()
		_, _ = s.db.AsyncTask.Update().
			Where(query.AsyncTask.TaskId.Equals(taskID)).
			Set(
				query.AsyncTask.Status.Set("failed"),
				query.AsyncTask.ErrorMessage.Set(err.Error()),
				query.AsyncTask.LogText.Set("Failed to submit job to builder: "+err.Error()+"\n"),
				query.AsyncTask.FinishedAt.Set(fin),
			).
			Do(ctx)
		return
	}

	ticker := time.NewTicker(800 * time.Millisecond)
	defer ticker.Stop()

	for range ticker.C {
		job, err := s.cfg.Builder.GetJob(ctx, taskID)
		if err != nil {
			continue
		}

		if job.Status == "queued" || job.Status == "running" {
			_, _ = s.db.AsyncTask.Update().
				Where(query.AsyncTask.TaskId.Equals(taskID)).
				Set(
					query.AsyncTask.Status.Set("running"),
					query.AsyncTask.LogText.Set(job.LogText),
				).
				Do(ctx)
			continue
		}

		fin := time.Now().UTC()
		if job.Status == "failed" {
			_, _ = s.db.AsyncTask.Update().
				Where(query.AsyncTask.TaskId.Equals(taskID)).
				Set(
					query.AsyncTask.Status.Set("failed"),
					query.AsyncTask.LogText.Set(job.LogText),
					query.AsyncTask.ErrorMessage.Set(job.Error),
					query.AsyncTask.FinishedAt.Set(fin),
				).
				Do(ctx)
			return
		}

		if job.Status == "succeeded" {
			pluginsJSON, _ := json.Marshal(buildReq.Plugins)
			modulesJSON, _ := json.Marshal(job.Modules)
			artifactPath := job.ArtifactPath
			if s.cfg.ArtifactsDir != "" {
				artifactPath = filepath.Join(s.cfg.ArtifactsDir, taskID, "caddy")
			}

			// Register built binary in CaddyBinary table
			_, binErr := s.db.CaddyBinary.Create().
				Set(
					query.CaddyBinary.BinaryId.Set(taskID),
					query.CaddyBinary.CaddyVersion.Set(job.CaddyVersion),
					query.CaddyBinary.RequestedVersion.Set(defaultStr(buildReq.CaddyVersion, "latest")),
					query.CaddyBinary.PluginsJson.Set(string(pluginsJSON)),
					query.CaddyBinary.ModulesJson.Set(string(modulesJSON)),
					query.CaddyBinary.Sha256.Set(job.SHA256),
					query.CaddyBinary.SizeBytes.Set(int(job.SizeBytes)),
					query.CaddyBinary.StoragePath.Set(artifactPath),
					query.CaddyBinary.Source.Set("xcaddy"),
					query.CaddyBinary.IsActive.Set(false),
				).
				Do(ctx)
			if binErr != nil {
				s.logger.Error("failed to persist CaddyBinary row", "error", binErr)
			}

			resJSON, _ := json.Marshal(map[string]any{
				"binaryId":     taskID,
				"caddyVersion": job.CaddyVersion,
				"sha256":       job.SHA256,
				"sizeBytes":    job.SizeBytes,
				"modules":      job.Modules,
				"plugins":      buildReq.Plugins,
			})
			_, _ = s.db.AsyncTask.Update().
				Where(query.AsyncTask.TaskId.Equals(taskID)).
				Set(
					query.AsyncTask.Status.Set("succeeded"),
					query.AsyncTask.LogText.Set(job.LogText),
					query.AsyncTask.ResultJson.Set(string(resJSON)),
					query.AsyncTask.BinaryId.Set(taskID),
					query.AsyncTask.FinishedAt.Set(fin),
				).
				Do(ctx)
			return
		}
	}
}

func (s *Service) ListBinaries(ctx context.Context) ([]model.CaddyBinary, error) {
	return s.db.CaddyBinary.Query().
		OrderBy(query.CaddyBinary.CreatedAt.Desc()).
		OrderBy(query.CaddyBinary.Id.Desc()).
		Do(ctx)
}

// DeleteBinaryResult reports what was removed for a deleted binary.
type DeleteBinaryResult struct {
	BinaryID      string `json:"binaryId"`
	FreedBytes    int    `json:"freedBytes"`
	RemovedStaged bool   `json:"removedStaged"`
	RemovedBuild  bool   `json:"removedBuildArtifacts"`
}

// DeleteBinary removes an inactive, non-bundled Caddy binary: the staged copy in
// the caddy container, the builder artifacts, and finally the registry row.
// Each step is idempotent, so a failed call can safely be retried.
func (s *Service) DeleteBinary(ctx context.Context, binaryID, actor, ip string) (*DeleteBinaryResult, error) {
	bins, err := s.db.CaddyBinary.Query().Where(query.CaddyBinary.BinaryId.Equals(binaryID)).Take(1).Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(bins) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Binary not found: %s", binaryID)}
	}
	bin := bins[0]
	if bin.BinaryId == supervisor.ProtectedBinaryID || bin.Source == "bundled" {
		return nil, &APIError{HTTPStatus: 400, Code: "BINARY_PROTECTED", Message: "The bundled baseline binary is kept as a fallback and cannot be deleted"}
	}
	if bin.IsActive {
		return nil, &APIError{HTTPStatus: 409, Code: "BINARY_ACTIVE", Message: "The active Caddy binary cannot be deleted; switch to another binary first"}
	}

	release, conflict := s.cfg.OpLock.TryAcquire("binary-delete", actor, "")
	if conflict != nil {
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "OPERATION_LOCKED",
			Message:    fmt.Sprintf("Operation %s is currently in progress; please wait until it completes", conflict.Operation),
			Lock:       conflict,
		}
	}
	defer release()

	running, err := s.db.AsyncTask.Query().
		Where(query.AsyncTask.BinaryId.Equals(&binaryID)).
		Where(query.AsyncTask.Status.In("pending", "running")).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(running) > 0 {
		return nil, &APIError{HTTPStatus: 409, Code: "BINARY_IN_USE", Message: fmt.Sprintf("Task %s is still using this binary", running[0].TaskId)}
	}

	res := &DeleteBinaryResult{BinaryID: binaryID}
	fail := func(step string, err error) (*DeleteBinaryResult, error) {
		msg := fmt.Sprintf("%s: %v", step, err)
		s.recordAudit(ctx, "binary.delete", binaryID, "failed", msg, actor, ip)
		return nil, &APIError{HTTPStatus: 502, Code: "BINARY_DELETE_FAILED", Message: msg + " (registry entry kept; safe to retry)"}
	}

	if s.cfg.Supervisor != nil {
		if st, err := s.cfg.Supervisor.Status(ctx); err == nil && st.ActiveBinaryID == binaryID {
			return nil, &APIError{HTTPStatus: 409, Code: "BINARY_ACTIVE", Message: "The supervisor reports this binary as active; refresh and switch to another binary first"}
		}
		dr, err := s.cfg.Supervisor.DeleteBinary(ctx, binaryID)
		if err != nil {
			return fail("Failed to remove staged binary", err)
		}
		res.RemovedStaged = dr.Removed
	}
	if s.cfg.Builder != nil && bin.Source != "bundled" {
		if err := s.cfg.Builder.DeleteArtifacts(ctx, binaryID); err != nil {
			return fail("Failed to remove build artifacts", err)
		}
		res.RemovedBuild = true
	}

	if _, err := s.db.CaddyBinary.Delete().Where(query.CaddyBinary.Id.Equals(bin.Id)).Do(ctx); err != nil {
		return nil, err
	}
	res.FreedBytes = bin.SizeBytes
	s.recordAudit(ctx, "binary.delete", binaryID, "success",
		fmt.Sprintf("Deleted Caddy binary %s (%s, %d bytes)", binaryID, bin.CaddyVersion, bin.SizeBytes), actor, ip)
	return res, nil
}

func (s *Service) ValidateCandidateBinary(ctx context.Context, binaryID string) (*supervisor.SwitchBinaryResponse, error) {
	bins, err := s.db.CaddyBinary.Query().
		Where(query.CaddyBinary.BinaryId.Equals(binaryID)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(bins) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Binary not found: %s", binaryID)}
	}
	bin := bins[0]
	if s.cfg.Supervisor == nil {
		return nil, &APIError{HTTPStatus: 503, Code: "SUPERVISOR_UNAVAILABLE", Message: "Process supervisor is not connected"}
	}

	res, err := s.cfg.Supervisor.SwitchBinary(ctx, supervisor.SwitchBinaryRequest{
		BinaryID:      bin.BinaryId,
		CandidatePath: bin.StoragePath,
		DryRunOnly:    true,
	})
	if err != nil {
		return nil, err
	}
	if res.OK {
		if activeRev, _, aErr := s.getActiveRevision(ctx); aErr == nil {
			_, _ = s.db.CaddyBinary.Update().
				Where(query.CaddyBinary.Id.Equals(bin.Id)).
				Set(query.CaddyBinary.LastValidatedRev.Set(activeRev.RevisionNumber)).
				Do(ctx)
		}
	}
	return res, nil
}

func (s *Service) StartSwitchBinary(ctx context.Context, binaryID string, confirm bool, actor, ip string) (*model.AsyncTask, error) {
	if !confirm {
		return nil, &APIError{
			HTTPStatus: 400,
			Code:       "CONFIRMATION_REQUIRED",
			Message:    "Switching binaries briefly interrupts site traffic; please validate first and confirm the switch",
		}
	}

	bins, err := s.db.CaddyBinary.Query().
		Where(query.CaddyBinary.BinaryId.Equals(binaryID)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(bins) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Binary not found: %s", binaryID)}
	}
	bin := bins[0]

	taskID := "switch-" + shortID()
	release, conflict := s.cfg.OpLock.TryAcquire("switch", actor, taskID)
	if conflict != nil {
		s.recordAudit(ctx, "binary.switch", binaryID, "conflict", "Switch rejected: operation lock is busy", actor, ip)
		return nil, &APIError{
			HTTPStatus: 409,
			Code:       "OPERATION_LOCKED",
			Message:    fmt.Sprintf("Operation %s is currently in progress; please wait until it completes", conflict.Operation),
			Lock:       conflict,
		}
	}

	paramsBytes, _ := json.Marshal(map[string]string{
		"binaryId":      bin.BinaryId,
		"caddyVersion":  bin.CaddyVersion,
		"candidatePath": bin.StoragePath,
	})
	now := time.Now().UTC()
	_, err = s.db.AsyncTask.Create().
		Set(
			query.AsyncTask.TaskId.Set(taskID),
			query.AsyncTask.TaskType.Set("switch"),
			query.AsyncTask.Status.Set("running"),
			query.AsyncTask.ParamsJson.Set(string(paramsBytes)),
			query.AsyncTask.BinaryId.Set(bin.BinaryId),
			query.AsyncTask.LogText.Set(fmt.Sprintf("==> Switching to binary %s (%s)\n==> Validating active configuration with candidate binary...\n", bin.BinaryId, bin.CaddyVersion)),
			query.AsyncTask.StartedAt.Set(now),
			query.AsyncTask.CreatedBy.Set(actor),
		).
		Do(ctx)
	if err != nil {
		release()
		return nil, err
	}
	task, err := s.db.AsyncTask.FindUnique(ctx, query.AsyncTask.TaskId.Equals(taskID))
	if err != nil {
		release()
		return nil, err
	}

	go func() {
		defer release()
		bgCtx := context.Background()
		res, callErr := s.cfg.Supervisor.SwitchBinary(bgCtx, supervisor.SwitchBinaryRequest{
			BinaryID:      bin.BinaryId,
			CandidatePath: bin.StoragePath,
			DryRunOnly:    false,
		})
		fin := time.Now().UTC()

		if callErr != nil {
			errMsg := callErr.Error()
			_, _ = s.db.AsyncTask.Update().
				Where(query.AsyncTask.TaskId.Equals(taskID)).
				Set(
					query.AsyncTask.Status.Set("failed"),
					query.AsyncTask.ErrorMessage.Set(errMsg),
					query.AsyncTask.LogText.Set(task.LogText+"[ERROR] "+errMsg+"\n"),
					query.AsyncTask.FinishedAt.Set(fin),
				).
				Do(bgCtx)
			s.recordAudit(bgCtx, "binary.switch", bin.BinaryId, "failed", errMsg, actor, ip)
			return
		}

		resJSON, _ := json.Marshal(res)
		if !res.OK {
			status := "failed"
			if res.RolledBack {
				status = "rolled_back"
			}
			logBuf := task.LogText + "[ERROR] " + res.Error + "\n"
			if res.RawOutput != "" {
				logBuf += res.RawOutput + "\n"
			}
			if res.RolledBack {
				logBuf += "==> Automatically rolled back to the previous working binary and configuration.\n"
			}
			_, _ = s.db.AsyncTask.Update().
				Where(query.AsyncTask.TaskId.Equals(taskID)).
				Set(
					query.AsyncTask.Status.Set(status),
					query.AsyncTask.ErrorMessage.Set(res.Error),
					query.AsyncTask.ResultJson.Set(string(resJSON)),
					query.AsyncTask.LogText.Set(logBuf),
					query.AsyncTask.FinishedAt.Set(fin),
				).
				Do(bgCtx)
			s.recordAudit(bgCtx, "binary.switch", bin.BinaryId, "failed", res.Error, actor, ip)
			return
		}

		// Update active binary in DB atomically
		_ = s.db.Tx(bgCtx, func(tx *client.Client) error {
			if _, err := tx.CaddyBinary.Update().
				Where(query.CaddyBinary.IsActive.Equals(true)).
				Set(query.CaddyBinary.IsActive.Set(false)).
				DoMany(bgCtx); err != nil {
				return err
			}
			upd := tx.CaddyBinary.Update().
				Where(query.CaddyBinary.Id.Equals(bin.Id)).
				Set(query.CaddyBinary.IsActive.Set(true))
			if res.BinaryMeta != nil && res.BinaryMeta.BinaryPath != "" {
				upd = upd.Set(query.CaddyBinary.StoragePath.Set(res.BinaryMeta.BinaryPath))
			}
			_, err := upd.Do(bgCtx)
			return err
		})

		logBuf := task.LogText + fmt.Sprintf("==> Validation passed; restarted Caddy subprocess and verified health check!\n==> Active version: %s (SHA-256: %s)\n",
			bin.CaddyVersion, bin.Sha256)
		_, _ = s.db.AsyncTask.Update().
			Where(query.AsyncTask.TaskId.Equals(taskID)).
			Set(
				query.AsyncTask.Status.Set("succeeded"),
				query.AsyncTask.ResultJson.Set(string(resJSON)),
				query.AsyncTask.LogText.Set(logBuf),
				query.AsyncTask.FinishedAt.Set(fin),
			).
			Do(bgCtx)
		s.recordAudit(bgCtx, "binary.switch", bin.BinaryId, "success",
			fmt.Sprintf("Switched Caddy binary to %s (%s)", bin.BinaryId, bin.CaddyVersion), actor, ip)
	}()

	return task, nil
}

func (s *Service) GetTask(ctx context.Context, taskID string) (*model.AsyncTask, error) {
	rows, err := s.db.AsyncTask.Query().
		Where(query.AsyncTask.TaskId.Equals(taskID)).
		Take(1).
		Do(ctx)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: "Task not found"}
	}
	return &rows[0], nil
}

func (s *Service) ListTasks(ctx context.Context) ([]model.AsyncTask, error) {
	return s.db.AsyncTask.Query().
		OrderBy(query.AsyncTask.Id.Desc()).
		Take(50).
		Do(ctx)
}

func (s *Service) RuntimeStatus(ctx context.Context) (map[string]any, error) {
	activeRev, _, _ := s.getActiveRevision(ctx)
	activeBins, _ := s.db.CaddyBinary.Query().Where(query.CaddyBinary.IsActive.Equals(true)).Take(1).Do(ctx)

	var supStatus *supervisor.StatusResponse
	var supErr string
	if s.cfg.Supervisor != nil {
		st, err := s.cfg.Supervisor.Status(ctx)
		if err != nil {
			supErr = err.Error()
		} else {
			supStatus = st
		}
	}

	var activeBin any
	if len(activeBins) > 0 {
		activeBin = activeBins[0]
	}

	return map[string]any{
		"supervisor":      supStatus,
		"supervisorError": supErr,
		"activeRevision":  activeRev,
		"activeBinary":    activeBin,
		"operationLock":   s.cfg.OpLock.Status(),
	}, nil
}

func (s *Service) ListAuditLogs(ctx context.Context) ([]model.AuditLog, error) {
	return s.db.AuditLog.Query().
		OrderBy(query.AuditLog.Id.Desc()).
		Take(100).
		Do(ctx)
}

func (s *Service) recordAudit(ctx context.Context, action, target, status, summary, actor, ip string) {
	_, _ = s.db.AuditLog.Create().
		Set(
			query.AuditLog.Action.Set(action),
			query.AuditLog.Target.Set(target),
			query.AuditLog.Status.Set(status),
			query.AuditLog.Summary.Set(summary),
			query.AuditLog.Actor.Set(actor),
			query.AuditLog.IpAddress.Set(ip),
		).
		Do(ctx)
}

// --- Helpers ---

func readSeedWorkspace(seedDir string) ([]SnapshotFile, error) {
	var out []SnapshotFile
	mainPath := filepath.Join(seedDir, "Caddyfile")
	mainBytes, err := os.ReadFile(mainPath)
	if err != nil {
		return nil, err
	}
	out = append(out, SnapshotFile{
		Path:     "Caddyfile",
		Kind:     "main",
		Content:  string(mainBytes),
		Disabled: false,
		SHA256:   sha256Str(string(mainBytes)),
	})

	sitesDir := filepath.Join(seedDir, "sites")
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
			src := string(b)
			dis, _ := caddyfile.DetectDisabledSite(src)
			out = append(out, SnapshotFile{
				Path:     "sites/" + name,
				Kind:     "site",
				Content:  src,
				Disabled: dis,
				SHA256:   sha256Str(src),
			})
		}
	}
	return out, nil
}

func draftFilesToSnapshot(files []model.DraftFile) []SnapshotFile {
	out := make([]SnapshotFile, len(files))
	for i, f := range files {
		out[i] = SnapshotFile{
			Path:     f.Path,
			Kind:     f.Kind,
			Content:  f.Content,
			Disabled: f.Disabled,
			SHA256:   sha256Str(f.Content),
		}
	}
	return out
}

func computeWorkspaceDiffs(activeMap map[string]SnapshotFile, candidate []SnapshotFile) ([]caddyfile.FileDiff, bool) {
	candMap := make(map[string]SnapshotFile, len(candidate))
	pathSet := make(map[string]bool)
	for p := range activeMap {
		pathSet[p] = true
	}
	for _, c := range candidate {
		candMap[c.Path] = c
		pathSet[c.Path] = true
	}
	var allPaths []string
	for p := range pathSet {
		allPaths = append(allPaths, p)
	}
	sort.Slice(allPaths, func(i, j int) bool {
		if allPaths[i] == "Caddyfile" {
			return true
		}
		if allPaths[j] == "Caddyfile" {
			return false
		}
		return allPaths[i] < allPaths[j]
	})

	diffs := make([]caddyfile.FileDiff, 0)
	hasChanges := false
	for _, p := range allPaths {
		oldTxt := ""
		if a, ok := activeMap[p]; ok {
			oldTxt = a.Content
		}
		newTxt := ""
		if c, ok := candMap[p]; ok {
			newTxt = c.Content
		}
		if oldTxt != newTxt {
			hasChanges = true
			diffs = append(diffs, caddyfile.ComputeFileDiff(p, oldTxt, newTxt, 3))
		}
	}
	return diffs, hasChanges
}

func normalizeConfigPath(p string) string {
	p = strings.TrimSpace(filepath.ToSlash(p))
	p = strings.TrimPrefix(p, "/")
	return p
}

func validateEditablePath(p string) error {
	if p == "Caddyfile" {
		return nil
	}
	if !strings.HasPrefix(p, "sites/") || !strings.HasSuffix(p, ".caddy") {
		return fmt.Errorf("site path must match sites/*.caddy: %q", p)
	}
	base := strings.TrimPrefix(p, "sites/")
	if strings.Contains(base, "/") || strings.Contains(base, "..") || base == ".caddy" {
		return fmt.Errorf("invalid site filename: %q", p)
	}
	return nil
}

func sha256Str(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func shortID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%d-%s", time.Now().Unix(), hex.EncodeToString(b))
}

func defaultStr(s, def string) string {
	if s == "" {
		return def
	}
	return s
}
