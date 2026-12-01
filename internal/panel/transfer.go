package panel

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"caddy-panel/internal/caddyfile"
	"caddy-panel/internal/db/gen/query"
)

// Import / export of the whole Caddy configuration workspace (main Caddyfile
// plus sites/*.caddy) as a portable .zip or .tar.gz archive.

const (
	exportManifestName   = "caddy-panel.json"
	exportManifestFormat = "caddy-panel-export"

	MaxImportUploadBytes   = 10 << 20 // compressed upload
	maxImportFileBytes     = 1 << 20  // per extracted file
	maxImportTotalBytes    = 20 << 20 // all extracted files
	maxImportArchiveFiles  = 1000     // entries inspected
	maxImportConfigFiles   = 500      // Caddyfile + site files kept
	importModeMerge        = "merge"
	importModeReplace      = "replace"
	exportSourceDraft      = "draft"
	exportSourceActive     = "active"
	exportSourceRevision   = "revision"
	exportFormatZip        = "zip"
	exportFormatTarGz      = "tar.gz"
	sitesDirPrefix         = "sites/"
	caddyfileName          = "Caddyfile"
	siteFileExt            = ".caddy"
	importSkipReasonOther  = "not a Caddyfile or sites/*.caddy file"
	importSkipReasonNested = "site files must be directly inside sites/"
)

/* ------------------------------------------------------------------ */
/* Export                                                             */
/* ------------------------------------------------------------------ */

type ExportRequest struct {
	Source   string // draft | active | revision
	Revision int    // for Source == revision
	Format   string // zip | tar.gz
}

type exportManifest struct {
	Format       string               `json:"format"`
	Version      int                  `json:"version"`
	Source       string               `json:"source"`
	Revision     int                  `json:"revision,omitempty"`
	DraftVersion int                  `json:"draftVersion,omitempty"`
	ExportedAt   time.Time            `json:"exportedAt"`
	ExportedBy   string               `json:"exportedBy"`
	Files        []exportManifestFile `json:"files"`
}

type exportManifestFile struct {
	Path     string `json:"path"`
	SHA256   string `json:"sha256"`
	Disabled bool   `json:"disabled,omitempty"`
}

type ExportResult struct {
	FileName    string
	ContentType string
	Data        []byte
	FileCount   int
}

func (s *Service) Export(ctx context.Context, req ExportRequest, actor, ip string) (*ExportResult, error) {
	format := req.Format
	if format == "" {
		format = exportFormatZip
	}
	if format != exportFormatZip && format != exportFormatTarGz {
		return nil, &APIError{HTTPStatus: 400, Code: "INVALID_FORMAT", Message: "format must be zip or tar.gz"}
	}

	manifest := exportManifest{
		Format:     exportManifestFormat,
		Version:    1,
		Source:     req.Source,
		ExportedAt: time.Now().UTC(),
		ExportedBy: actor,
	}
	var files []SnapshotFile
	var label string
	switch req.Source {
	case "", exportSourceDraft:
		manifest.Source = exportSourceDraft
		ds, draftFiles, err := s.getDraftState(ctx)
		if err != nil {
			return nil, err
		}
		files = draftFilesToSnapshot(draftFiles)
		manifest.Revision = ds.BaseRevision
		manifest.DraftVersion = ds.DraftVersion
		label = fmt.Sprintf("draft-v%d", ds.DraftVersion)
	case exportSourceActive:
		rev, active, err := s.getActiveRevision(ctx)
		if err != nil {
			return nil, err
		}
		for _, f := range active {
			files = append(files, f)
		}
		manifest.Revision = rev.RevisionNumber
		label = fmt.Sprintf("r%d", rev.RevisionNumber)
	case exportSourceRevision:
		rows, err := s.db.Revision.Query().Where(query.Revision.RevisionNumber.Equals(req.Revision)).Take(1).Do(ctx)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, &APIError{HTTPStatus: 404, Code: "NOT_FOUND", Message: fmt.Sprintf("Revision #%d not found", req.Revision)}
		}
		if err := json.Unmarshal([]byte(rows[0].FilesJson), &files); err != nil {
			return nil, fmt.Errorf("decode revision #%d: %w", req.Revision, err)
		}
		manifest.Revision = req.Revision
		label = fmt.Sprintf("r%d", req.Revision)
	default:
		return nil, &APIError{HTTPStatus: 400, Code: "INVALID_SOURCE", Message: "source must be draft, active or revision"}
	}
	sortConfigFiles(files)

	for _, f := range files {
		manifest.Files = append(manifest.Files, exportManifestFile{Path: f.Path, SHA256: sha256Str(f.Content), Disabled: f.Disabled})
	}
	manifestJSON, _ := json.MarshalIndent(manifest, "", "  ")

	entries := make([]archiveEntry, 0, len(files)+1)
	for _, f := range files {
		entries = append(entries, archiveEntry{name: f.Path, data: []byte(f.Content)})
	}
	entries = append(entries, archiveEntry{name: exportManifestName, data: append(manifestJSON, '\n')})

	var (
		data []byte
		err  error
		ext  = "zip"
		ct   = "application/zip"
	)
	if format == exportFormatTarGz {
		data, err = writeTarGz(entries, manifest.ExportedAt)
		ext, ct = "tar.gz", "application/gzip"
	} else {
		data, err = writeZip(entries, manifest.ExportedAt)
	}
	if err != nil {
		return nil, err
	}

	s.recordAudit(ctx, "config.export", manifest.Source, "success",
		fmt.Sprintf("Exported %d file(s) from %s as %s", len(files), label, ext), actor, ip)
	return &ExportResult{
		FileName:    fmt.Sprintf("caddy-panel-%s-%s.%s", label, manifest.ExportedAt.Format("20060102-150405"), ext),
		ContentType: ct,
		Data:        data,
		FileCount:   len(files),
	}, nil
}

type archiveEntry struct {
	name string
	data []byte
}

func writeZip(entries []archiveEntry, mtime time.Time) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: e.name, Method: zip.Deflate, Modified: mtime})
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(e.data); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func writeTarGz(entries []archiveEntry, mtime time.Time) ([]byte, error) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	dirs := map[string]bool{}
	for _, e := range entries {
		if dir := path.Dir(e.name); dir != "." && !dirs[dir] {
			dirs[dir] = true
			if err := tw.WriteHeader(&tar.Header{Name: dir + "/", Typeflag: tar.TypeDir, Mode: 0o755, ModTime: mtime}); err != nil {
				return nil, err
			}
		}
		if err := tw.WriteHeader(&tar.Header{Name: e.name, Typeflag: tar.TypeReg, Mode: 0o644, Size: int64(len(e.data)), ModTime: mtime}); err != nil {
			return nil, err
		}
		if _, err := tw.Write(e.data); err != nil {
			return nil, err
		}
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	if err := gz.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

/* ------------------------------------------------------------------ */
/* Import                                                             */
/* ------------------------------------------------------------------ */

type ImportOptions struct {
	Mode        string `json:"mode"`        // merge | replace
	IncludeMain bool   `json:"includeMain"` // also import the main Caddyfile when present
}

type ImportFilePlan struct {
	Path       string             `json:"path"`
	Kind       string             `json:"kind"`   // main | site
	Status     string             `json:"status"` // added | modified | unchanged | deleted | ignored
	Disabled   bool               `json:"disabled,omitempty"`
	Addresses  []string           `json:"addresses,omitempty"`
	ParseError string             `json:"parseError,omitempty"`
	Note       string             `json:"note,omitempty"`
	Diff       caddyfile.FileDiff `json:"diff"`
}

type ImportSkipped struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

type ImportPreview struct {
	Mode         string           `json:"mode"`
	IncludeMain  bool             `json:"includeMain"`
	HasMain      bool             `json:"hasMain"`
	Manifest     *exportManifest  `json:"manifest,omitempty"`
	Files        []ImportFilePlan `json:"files"`
	Skipped      []ImportSkipped  `json:"skipped"`
	Warnings     []string         `json:"warnings"`
	Added        int              `json:"added"`
	Modified     int              `json:"modified"`
	Deleted      int              `json:"deleted"`
	Unchanged    int              `json:"unchanged"`
	HasChanges   bool             `json:"hasChanges"`
	BaseRevision int              `json:"baseRevision"`
	DraftVersion int              `json:"draftVersion"`
}

type ImportApplyResult struct {
	Preview *ImportPreview `json:"preview"`
	Draft   *DraftOverview `json:"draft"`
}

// importedFile is a validated configuration file extracted from an upload.
type importedFile struct {
	path    string
	content string
}

// PreviewImport parses an uploaded archive and compares it with the current draft.
// Nothing is written.
func (s *Service) PreviewImport(ctx context.Context, fileName string, data []byte, opts ImportOptions) (*ImportPreview, error) {
	preview, _, err := s.planImport(ctx, fileName, data, opts)
	return preview, err
}

// ApplyImport writes the import plan into the draft (not the live config);
// it is published through the normal validate & publish flow.
func (s *Service) ApplyImport(
	ctx context.Context, fileName string, data []byte, opts ImportOptions, baseRevision, draftVersion int, actor, ip string,
) (*ImportApplyResult, error) {
	preview, req, err := s.planImport(ctx, fileName, data, opts)
	if err != nil {
		return nil, err
	}
	if !preview.HasChanges {
		return nil, &APIError{HTTPStatus: 400, Code: "NOTHING_TO_IMPORT", Message: "The archive does not change the current draft"}
	}
	req.BaseRevision = baseRevision
	req.DraftVersion = draftVersion
	overview, err := s.SaveDraft(ctx, *req, actor, ip)
	if err != nil {
		s.recordAudit(ctx, "config.import", fileName, "failed", err.Error(), actor, ip)
		return nil, err
	}
	s.recordAudit(ctx, "config.import", fileName, "success",
		fmt.Sprintf("Imported %s (%s): %d added, %d modified, %d deleted", fileName, preview.Mode, preview.Added, preview.Modified, preview.Deleted),
		actor, ip)
	return &ImportApplyResult{Preview: preview, Draft: overview}, nil
}

func (s *Service) planImport(ctx context.Context, fileName string, data []byte, opts ImportOptions) (*ImportPreview, *SaveDraftRequest, error) {
	switch opts.Mode {
	case "":
		opts.Mode = importModeMerge
	case importModeMerge, importModeReplace:
	default:
		return nil, nil, &APIError{HTTPStatus: 400, Code: "INVALID_MODE", Message: "mode must be merge or replace"}
	}

	imported, skipped, manifest, err := extractImport(fileName, data)
	if err != nil {
		return nil, nil, &APIError{HTTPStatus: 400, Code: "INVALID_ARCHIVE", Message: err.Error()}
	}

	ds, draftFiles, err := s.getDraftState(ctx)
	if err != nil {
		return nil, nil, err
	}
	current := make(map[string]string, len(draftFiles))
	for _, f := range draftFiles {
		current[f.Path] = f.Content
	}

	preview := &ImportPreview{
		Mode:         opts.Mode,
		IncludeMain:  opts.IncludeMain,
		Manifest:     manifest,
		Files:        []ImportFilePlan{},
		Skipped:      skipped,
		Warnings:     []string{},
		BaseRevision: ds.BaseRevision,
		DraftVersion: ds.DraftVersion,
	}
	req := &SaveDraftRequest{}
	importedSites := map[string]bool{}
	siteCount := 0

	for _, f := range imported {
		kind := "site"
		if f.path == caddyfileName {
			kind = "main"
			preview.HasMain = true
		} else {
			importedSites[f.path] = true
			siteCount++
		}
		plan := ImportFilePlan{Path: f.path, Kind: kind}

		if kind == "main" {
			if _, err := caddyfile.ParseGlobalFile(f.content); err != nil {
				plan.ParseError = err.Error()
			}
			if !strings.Contains(f.content, "import sites/*") {
				preview.Warnings = append(preview.Warnings,
					"The imported Caddyfile has no `import sites/*.caddy`; site files would not be loaded by Caddy.")
			}
			if !opts.IncludeMain {
				plan.Status = "ignored"
				plan.Note = "Main Caddyfile import is turned off"
				preview.Files = append(preview.Files, plan)
				continue
			}
		} else {
			if sv, err := caddyfile.ParseSiteFile(f.path, f.content); err != nil {
				plan.ParseError = err.Error()
			} else {
				plan.Disabled = sv.Disabled
				for _, b := range sv.Blocks {
					plan.Addresses = append(plan.Addresses, b.Addresses...)
				}
			}
		}

		old, exists := current[f.path]
		switch {
		case !exists:
			plan.Status = "added"
			preview.Added++
		case old == f.content:
			plan.Status = "unchanged"
			preview.Unchanged++
		default:
			plan.Status = "modified"
			preview.Modified++
		}
		if plan.Status != "unchanged" {
			plan.Diff = caddyfile.ComputeFileDiff(f.path, old, f.content, 3)
			raw := f.content
			req.Upserts = append(req.Upserts, DraftUpsertItem{Path: f.path, Raw: &raw})
		}
		preview.Files = append(preview.Files, plan)
	}

	if opts.Mode == importModeReplace {
		var removed []string
		for p := range current {
			if p != caddyfileName && !importedSites[p] {
				removed = append(removed, p)
			}
		}
		sort.Strings(removed)
		for _, p := range removed {
			req.DeletePaths = append(req.DeletePaths, p)
			preview.Deleted++
			preview.Files = append(preview.Files, ImportFilePlan{
				Path: p, Kind: "site", Status: "deleted",
				Diff: caddyfile.ComputeFileDiff(p, current[p], "", 3),
			})
		}
		if siteCount == 0 && len(removed) > 0 {
			preview.Warnings = append(preview.Warnings,
				fmt.Sprintf("The archive contains no site files; replace mode will delete all %d existing site(s).", len(removed)))
		}
	}

	for _, p := range preview.Files {
		if p.ParseError != "" && p.Status != "ignored" && p.Status != "deleted" {
			preview.Warnings = append(preview.Warnings,
				"Some files could not be parsed; they are imported as raw text and will be checked on validate.")
			break
		}
	}
	if len(imported) == 0 {
		return nil, nil, &APIError{HTTPStatus: 400, Code: "NOTHING_TO_IMPORT",
			Message: "No Caddyfile or sites/*.caddy files were found in the upload"}
	}

	sort.SliceStable(preview.Files, func(i, j int) bool {
		a, b := preview.Files[i], preview.Files[j]
		if (a.Path == caddyfileName) != (b.Path == caddyfileName) {
			return a.Path == caddyfileName
		}
		return a.Path < b.Path
	})
	preview.HasChanges = len(req.Upserts) > 0 || len(req.DeletePaths) > 0
	return preview, req, nil
}

/* ------------------------------------------------------------------ */
/* Archive extraction                                                 */
/* ------------------------------------------------------------------ */

type rawEntry struct {
	name string
	data []byte
}

// extractImport reads a .zip / .tar.gz / .tgz / .tar archive, or a single
// Caddyfile / *.caddy file, and maps entries onto workspace paths.
func extractImport(fileName string, data []byte) ([]importedFile, []ImportSkipped, *exportManifest, error) {
	if len(data) == 0 {
		return nil, nil, nil, errors.New("the uploaded file is empty")
	}
	var (
		entries []rawEntry
		err     error
	)
	lower := strings.ToLower(fileName)
	switch {
	case bytes.HasPrefix(data, []byte("PK\x03\x04")) || strings.HasSuffix(lower, ".zip"):
		entries, err = readZipEntries(data)
	case bytes.HasPrefix(data, []byte{0x1f, 0x8b}):
		entries, err = readTarEntries(data, true)
	case strings.HasSuffix(lower, ".tar"):
		entries, err = readTarEntries(data, false)
	default:
		// Single file upload.
		base := path.Base(strings.ReplaceAll(fileName, "\\", "/"))
		if base != caddyfileName && !strings.HasSuffix(base, siteFileExt) {
			return nil, nil, nil, errors.New("upload a .zip or .tar.gz archive, a Caddyfile, or a .caddy site file")
		}
		entries = []rawEntry{{name: base, data: data}}
	}
	if err != nil {
		return nil, nil, nil, err
	}
	return mapImportEntries(entries)
}

func readZipEntries(data []byte) ([]rawEntry, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("invalid zip archive: %w", err)
	}
	if len(zr.File) > maxImportArchiveFiles {
		return nil, fmt.Errorf("archive has too many entries (max %d)", maxImportArchiveFiles)
	}
	var out []rawEntry
	total := 0
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", f.Name, err)
		}
		b, err := readLimited(rc, f.Name, &total)
		rc.Close()
		if err != nil {
			return nil, err
		}
		out = append(out, rawEntry{name: f.Name, data: b})
	}
	return out, nil
}

func readTarEntries(data []byte, gzipped bool) ([]rawEntry, error) {
	var r io.Reader = bytes.NewReader(data)
	if gzipped {
		gz, err := gzip.NewReader(r)
		if err != nil {
			return nil, fmt.Errorf("invalid gzip data: %w", err)
		}
		defer gz.Close()
		r = gz
	}
	tr := tar.NewReader(r)
	var out []rawEntry
	total, count := 0, 0
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("invalid tar archive: %w", err)
		}
		if count++; count > maxImportArchiveFiles {
			return nil, fmt.Errorf("archive has too many entries (max %d)", maxImportArchiveFiles)
		}
		if h.Typeflag != tar.TypeReg {
			continue // directories, symlinks, devices are never imported
		}
		b, err := readLimited(tr, h.Name, &total)
		if err != nil {
			return nil, err
		}
		out = append(out, rawEntry{name: h.Name, data: b})
	}
	return out, nil
}

// readLimited enforces per-file and total extracted size limits (zip bombs).
func readLimited(r io.Reader, name string, total *int) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, maxImportFileBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", name, err)
	}
	if len(b) > maxImportFileBytes {
		return nil, fmt.Errorf("%s is larger than %d KiB", name, maxImportFileBytes>>10)
	}
	*total += len(b)
	if *total > maxImportTotalBytes {
		return nil, fmt.Errorf("archive expands beyond %d MiB", maxImportTotalBytes>>20)
	}
	return b, nil
}

func cleanEntryName(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = strings.TrimLeft(name, "/")
	for strings.HasPrefix(name, "./") {
		name = name[2:]
	}
	return name
}

func ignorableEntry(name string) bool {
	base := path.Base(name)
	return strings.HasPrefix(name, "__MACOSX/") || strings.Contains(name, "/__MACOSX/") ||
		base == ".DS_Store" || strings.HasPrefix(base, "._")
}

func mapImportEntries(entries []rawEntry) ([]importedFile, []ImportSkipped, *exportManifest, error) {
	skipped := []ImportSkipped{}
	var names []string
	byName := map[string][]byte{}
	for _, e := range entries {
		n := cleanEntryName(e.name)
		if n == "" || ignorableEntry(n) {
			continue
		}
		for _, part := range strings.Split(n, "/") {
			if part == ".." {
				return nil, nil, nil, fmt.Errorf("unsafe path in archive: %s", e.name)
			}
		}
		if _, dup := byName[n]; dup {
			return nil, nil, nil, fmt.Errorf("duplicate entry in archive: %s", n)
		}
		byName[n] = e.data
		names = append(names, n)
	}
	sort.Strings(names)

	// Strip a single common top-level directory (e.g. "caddy/" or "etc-caddy/").
	prefix := commonTopDir(names)

	var manifest *exportManifest
	files := []importedFile{}
	seen := map[string]bool{}
	for _, n := range names {
		rel := strings.TrimPrefix(n, prefix)
		data := byName[n]
		var target string
		switch {
		case rel == exportManifestName:
			var m exportManifest
			if json.Unmarshal(data, &m) == nil && m.Format == exportManifestFormat {
				manifest = &m
			}
			continue
		case rel == caddyfileName:
			target = caddyfileName
		case strings.HasPrefix(rel, sitesDirPrefix) && strings.HasSuffix(rel, siteFileExt):
			if strings.Contains(strings.TrimPrefix(rel, sitesDirPrefix), "/") {
				skipped = append(skipped, ImportSkipped{Name: n, Reason: importSkipReasonNested})
				continue
			}
			target = rel
		case !strings.Contains(rel, "/") && strings.HasSuffix(rel, siteFileExt):
			target = sitesDirPrefix + rel // loose site file at the archive root
		default:
			skipped = append(skipped, ImportSkipped{Name: n, Reason: importSkipReasonOther})
			continue
		}
		if err := validateEditablePath(target); err != nil {
			skipped = append(skipped, ImportSkipped{Name: n, Reason: err.Error()})
			continue
		}
		if seen[target] {
			skipped = append(skipped, ImportSkipped{Name: n, Reason: "duplicate of " + target})
			continue
		}
		if !utf8.Valid(data) {
			skipped = append(skipped, ImportSkipped{Name: n, Reason: "not valid UTF-8 text"})
			continue
		}
		seen[target] = true
		content := strings.ReplaceAll(string(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))), "\r\n", "\n")
		files = append(files, importedFile{path: target, content: content})
		if len(files) > maxImportConfigFiles {
			return nil, nil, nil, fmt.Errorf("archive contains more than %d configuration files", maxImportConfigFiles)
		}
	}
	return files, skipped, manifest, nil
}

// commonTopDir returns "dir/" when every entry lives under the same top-level
// directory and that directory is not itself the "sites" folder.
func commonTopDir(names []string) string {
	if len(names) == 0 {
		return ""
	}
	first, _, ok := strings.Cut(names[0], "/")
	if !ok || first == "sites" {
		return ""
	}
	for _, n := range names[1:] {
		if top, _, ok := strings.Cut(n, "/"); !ok || top != first {
			return ""
		}
	}
	return first + "/"
}

// sortConfigFiles orders Caddyfile first, then sites alphabetically.
func sortConfigFiles(files []SnapshotFile) {
	sort.Slice(files, func(i, j int) bool {
		if (files[i].Path == caddyfileName) != (files[j].Path == caddyfileName) {
			return files[i].Path == caddyfileName
		}
		return files[i].Path < files[j].Path
	})
}
