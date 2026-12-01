package registry

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"caddy-panel/internal/db/gen/client"
	"caddy-panel/internal/db/gen/query"
)

const (
	DefaultPackagesURL = "https://caddyserver.com/api/packages"
	CacheKeyPackages   = "caddy_packages"
	CacheMaxAge        = 30 * time.Minute
)

// RequiredBasePackages are required by the existing Caddyfile (`trusted_proxies combine { cloudflare ... }`).
var RequiredBasePackages = []string{
	"github.com/fvbommel/caddy-combine-ip-ranges",
	"github.com/WeidiDeng/caddy-cloudflare-ip",
}

type PluginModule struct {
	Name string `json:"name"`
	Docs string `json:"docs,omitempty"`
}

type PluginPackage struct {
	Path        string         `json:"path"`
	Version     string         `json:"version,omitempty"`
	Updated     string         `json:"updated,omitempty"`
	Downloads   int            `json:"downloads"`
	Description string         `json:"description,omitempty"`
	Modules     []PluginModule `json:"modules"`
	Required    bool           `json:"required,omitempty"`
}

type SearchResult struct {
	Packages     []PluginPackage `json:"packages"`
	Total        int             `json:"total"`
	UpdatedAt    *time.Time      `json:"updatedAt,omitempty"`
	Cached       bool            `json:"cached"`
	OfflineStale bool            `json:"offlineStale,omitempty"`
	OfflineError string          `json:"offlineError,omitempty"`
}

type Service struct {
	db          *client.Client
	packagesURL string
	httpClient  *http.Client
}

func NewService(db *client.Client, packagesURL string) *Service {
	if packagesURL == "" {
		packagesURL = DefaultPackagesURL
	}
	return &Service{
		db:          db,
		packagesURL: packagesURL,
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
	}
}

func (s *Service) SetPackagesURL(u string) {
	s.packagesURL = u
}

func (s *Service) SetTransport(rt http.RoundTripper) {
	s.httpClient.Transport = rt
}

// Search queries the official Caddy /api/packages manifest (with SQLite persistence for offline caching)
// and filters packages by package path, module name, and description.
func (s *Service) Search(ctx context.Context, searchQuery string, forceRefresh bool) (*SearchResult, error) {
	cachedRow, _ := s.loadCache(ctx)

	var pkgs []PluginPackage
	var updatedAt *time.Time
	cached := false
	offlineStale := false
	offlineErrStr := ""

	needFetch := forceRefresh || cachedRow == nil || time.Since(cachedRow.FetchedAt) > CacheMaxAge
	if needFetch {
		fetched, err := s.fetchRemote(ctx)
		if err == nil {
			pkgs = fetched
			now := time.Now().UTC()
			updatedAt = &now
			_ = s.saveCache(ctx, pkgs, now)
		} else {
			if cachedRow != nil {
				_ = json.Unmarshal([]byte(cachedRow.PayloadJson), &pkgs)
				t := cachedRow.FetchedAt
				updatedAt = &t
				cached = true
				offlineStale = true
				offlineErrStr = err.Error()
			} else {
				return nil, fmt.Errorf("unable to fetch official plugin catalog and no local cache is available: %w", err)
			}
		}
	} else {
		_ = json.Unmarshal([]byte(cachedRow.PayloadJson), &pkgs)
		t := cachedRow.FetchedAt
		updatedAt = &t
		cached = true
	}

	reqSet := make(map[string]bool)
	for _, r := range RequiredBasePackages {
		reqSet[strings.ToLower(r)] = true
	}
	for i := range pkgs {
		if reqSet[strings.ToLower(pkgs[i].Path)] {
			pkgs[i].Required = true
		}
	}

	filtered := filterPackages(pkgs, searchQuery)
	return &SearchResult{
		Packages:     filtered,
		Total:        len(filtered),
		UpdatedAt:    updatedAt,
		Cached:       cached,
		OfflineStale: offlineStale,
		OfflineError: offlineErrStr,
	}, nil
}

func filterPackages(pkgs []PluginPackage, q string) []PluginPackage {
	q = strings.TrimSpace(strings.ToLower(q))
	if q == "" {
		out := make([]PluginPackage, len(pkgs))
		copy(out, pkgs)
		return out
	}
	tokens := strings.Fields(q)
	var out []PluginPackage
	for _, pkg := range pkgs {
		if matchesAllTokens(pkg, tokens) {
			out = append(out, pkg)
		}
	}
	return out
}

func matchesAllTokens(pkg PluginPackage, tokens []string) bool {
	pathLower := strings.ToLower(pkg.Path)
	descLower := strings.ToLower(pkg.Description)
	for _, tok := range tokens {
		matched := strings.Contains(pathLower, tok) || strings.Contains(descLower, tok)
		if !matched {
			for _, m := range pkg.Modules {
				if strings.Contains(strings.ToLower(m.Name), tok) ||
					strings.Contains(strings.ToLower(m.Docs), tok) {
					matched = true
					break
				}
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

func (s *Service) fetchRemote(ctx context.Context) ([]PluginPackage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.packagesURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "caddy-panel/1.0")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("registry HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	rawBytes, err := io.ReadAll(io.LimitReader(resp.Body, 25*1024*1024))
	if err != nil {
		return nil, err
	}
	return ParsePackagesPayload(rawBytes)
}

// ParsePackagesPayload parses the JSON response from https://caddyserver.com/api/packages
// (supporting both `{ "result": [...] }` and direct `[...]` array formats, and module objects or strings).
func ParsePackagesPayload(rawBytes []byte) ([]PluginPackage, error) {
	var wrapper struct {
		Result []json.RawMessage `json:"result"`
	}
	var items []json.RawMessage
	if err := json.Unmarshal(rawBytes, &wrapper); err == nil && wrapper.Result != nil {
		items = wrapper.Result
	} else if err := json.Unmarshal(rawBytes, &items); err != nil {
		return nil, fmt.Errorf("invalid /api/packages JSON payload: %w", err)
	}

	var out []PluginPackage
	for _, rawItem := range items {
		var obj struct {
			Path        string            `json:"path"`
			Version     string            `json:"version"`
			Latest      string            `json:"latest"`
			Updated     string            `json:"updated"`
			Downloads   int               `json:"downloads"`
			Description string            `json:"description"`
			Comment     string            `json:"comment"`
			Modules     []json.RawMessage `json:"modules"`
		}
		if err := json.Unmarshal(rawItem, &obj); err != nil || obj.Path == "" {
			continue
		}
		ver := obj.Version
		if ver == "" {
			ver = obj.Latest
		}
		desc := strings.TrimSpace(obj.Description)
		if desc == "" {
			desc = strings.TrimSpace(obj.Comment)
		}

		var mods []PluginModule
		var firstDoc string
		for _, rm := range obj.Modules {
			var modObj struct {
				Name string `json:"name"`
				Docs string `json:"docs"`
			}
			if err := json.Unmarshal(rm, &modObj); err == nil && modObj.Name != "" {
				docTrim := strings.TrimSpace(modObj.Docs)
				if firstDoc == "" && docTrim != "" {
					firstDoc = docTrim
				}
				mods = append(mods, PluginModule{
					Name: modObj.Name,
					Docs: docTrim,
				})
				continue
			}
			var modStr string
			if err := json.Unmarshal(rm, &modStr); err == nil && modStr != "" {
				mods = append(mods, PluginModule{Name: modStr})
			}
		}
		if desc == "" && firstDoc != "" {
			desc = firstDoc
		}

		out = append(out, PluginPackage{
			Path:        obj.Path,
			Version:     ver,
			Updated:     obj.Updated,
			Downloads:   obj.Downloads,
			Description: desc,
			Modules:     mods,
		})
	}

	// Sort by required first, then downloads desc, then path asc
	reqSet := make(map[string]bool)
	for _, r := range RequiredBasePackages {
		reqSet[strings.ToLower(r)] = true
	}
	sort.SliceStable(out, func(i, j int) bool {
		ri := reqSet[strings.ToLower(out[i].Path)]
		rj := reqSet[strings.ToLower(out[j].Path)]
		if ri != rj {
			return ri
		}
		if out[i].Downloads != out[j].Downloads {
			return out[i].Downloads > out[j].Downloads
		}
		return out[i].Path < out[j].Path
	})

	return out, nil
}

type cacheSnapshot struct {
	PayloadJson string
	FetchedAt   time.Time
}

func (s *Service) loadCache(ctx context.Context) (*cacheSnapshot, error) {
	rows, err := s.db.RegistryCache.Query().
		Where(query.RegistryCache.CacheKey.Equals(CacheKeyPackages)).
		Take(1).
		Do(ctx)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &cacheSnapshot{
		PayloadJson: rows[0].PayloadJson,
		FetchedAt:   rows[0].FetchedAt,
	}, nil
}

func (s *Service) saveCache(ctx context.Context, pkgs []PluginPackage, fetchedAt time.Time) error {
	b, err := json.Marshal(pkgs)
	if err != nil {
		return err
	}
	rows, err := s.db.RegistryCache.Query().
		Where(query.RegistryCache.CacheKey.Equals(CacheKeyPackages)).
		Take(1).
		Do(ctx)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		_, err = s.db.RegistryCache.Create().
			Set(
				query.RegistryCache.CacheKey.Set(CacheKeyPackages),
				query.RegistryCache.PayloadJson.Set(string(b)),
				query.RegistryCache.PackageCount.Set(len(pkgs)),
				query.RegistryCache.FetchedAt.Set(fetchedAt),
			).
			Do(ctx)
		return err
	}
	_, err = s.db.RegistryCache.Update().
		Where(query.RegistryCache.Id.Equals(rows[0].Id)).
		Set(
			query.RegistryCache.PayloadJson.Set(string(b)),
			query.RegistryCache.PackageCount.Set(len(pkgs)),
			query.RegistryCache.FetchedAt.Set(fetchedAt),
		).
		Do(ctx)
	return err
}
