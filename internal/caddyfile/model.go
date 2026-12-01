package caddyfile

import (
	"strings"
)

// SiteFileView is the bidirectional structured representation of a site Caddyfile.
type SiteFileView struct {
	Disabled     bool            `json:"disabled"`
	EffectiveRaw string          `json:"effectiveRaw,omitempty"`
	EnableDiff   string          `json:"enableDiff,omitempty"`
	Blocks       []SiteBlockView `json:"blocks"`
}

type SiteBlockView struct {
	ID          string             `json:"id"`
	Addresses   []string           `json:"addresses"`
	CommonLog   CommonLogSetting   `json:"commonLog"`
	TLS         TLSSetting         `json:"tls"`
	Root        RootSetting        `json:"root"`
	Encode      EncodeSetting      `json:"encode"`
	RequestBody RequestBodySetting `json:"requestBody"`
	CustomLog   CustomLogSetting   `json:"customLog"`
	Entries     []RouteEntryView   `json:"entries"`
}

type CommonLogSetting struct {
	ID      string `json:"id,omitempty"`
	Enabled bool   `json:"enabled"`
	LogName string `json:"logName,omitempty"`
}

type TLSSetting struct {
	ID       string `json:"id,omitempty"`
	Mode     string `json:"mode"` // "auto", "internal", "custom_files", "raw"
	CertFile string `json:"certFile,omitempty"`
	KeyFile  string `json:"keyFile,omitempty"`
	Raw      string `json:"raw,omitempty"`
}

type RootSetting struct {
	ID      string `json:"id,omitempty"`
	Enabled bool   `json:"enabled"`
	Matcher string `json:"matcher,omitempty"`
	Path    string `json:"path,omitempty"`
}

type EncodeSetting struct {
	ID         string   `json:"id,omitempty"`
	Enabled    bool     `json:"enabled"`
	Algorithms []string `json:"algorithms,omitempty"`
}

type RequestBodySetting struct {
	ID      string `json:"id,omitempty"`
	Enabled bool   `json:"enabled"`
	MaxSize string `json:"maxSize,omitempty"`
}

type CustomLogSetting struct {
	ID         string `json:"id,omitempty"`
	Enabled    bool   `json:"enabled"`
	OutputFile string `json:"outputFile,omitempty"`
	RollSize   string `json:"rollSize,omitempty"`
	RollKeep   string `json:"rollKeep,omitempty"`
}

type RouteEntryView struct {
	ID         string            `json:"id,omitempty"`
	Kind       string            `json:"kind"` // "handle", "handle_path", "matcher", "reverse_proxy", "import", "file_server", "try_files", "rewrite", "redir", "header", "respond", "metrics", "raw"
	Matcher    string            `json:"matcher,omitempty"`
	Children   []RouteEntryView  `json:"children,omitempty"`
	MatcherDef *NamedMatcherView `json:"matcherDef,omitempty"`
	Proxy      *ReverseProxyView `json:"proxy,omitempty"`
	ImportName string            `json:"importName,omitempty"`
	ImportArgs []string          `json:"importArgs,omitempty"`
	FileServer *FileServerView   `json:"fileServer,omitempty"`
	TryFiles   []string          `json:"tryFiles,omitempty"`
	RewriteTo  string            `json:"rewriteTo,omitempty"`
	RedirTo    string            `json:"redirTo,omitempty"`
	RedirCode  string            `json:"redirCode,omitempty"`
	Header     *HeaderBlockView  `json:"header,omitempty"`
	Respond    *RespondView      `json:"respond,omitempty"`
	RawName    string            `json:"rawName,omitempty"`
	RawText    string            `json:"rawText,omitempty"`
}

type NamedMatcherView struct {
	Name     string   `json:"name"`           // e.g. "@hls"
	Type     string   `json:"type"`           // "path", "path_regexp", "method", "header", "expression", "not", "block", "other"
	Args     []string `json:"args,omitempty"` // e.g. ["/blog", "/about"] or ["hls", `\.(m3u8|ts)$`]
	RawBlock string   `json:"rawBlock,omitempty"`
}

type HeaderOp struct {
	ID    string `json:"id,omitempty"`
	Op    string `json:"op"`              // "set", "add", "delete"
	Field string `json:"field"`           // e.g. "Host", "Via", "Access-Control-Allow-Origin"
	Value string `json:"value,omitempty"` // e.g. "{upstream_hostport}"
	Quote string `json:"quote,omitempty"`
}

type ReverseProxyView struct {
	Upstreams     []string          `json:"upstreams"`
	Imports       []SnippetCallView `json:"imports,omitempty"`
	HeadersUp     []HeaderOp        `json:"headersUp,omitempty"`
	HeadersDown   []HeaderOp        `json:"headersDown,omitempty"`
	FlushInterval string            `json:"flushInterval,omitempty"`
	// StreamCloseDelay keeps upgraded (WebSocket) and streaming connections
	// open for this long after a config reload instead of closing them.
	StreamCloseDelay string              `json:"streamCloseDelay,omitempty"`
	Transport        *ProxyTransportView `json:"transport,omitempty"`
	ExtraRaw         []RawChildView      `json:"extraRaw,omitempty"`
}

type SnippetCallView struct {
	ID   string   `json:"id,omitempty"`
	Name string   `json:"name"`
	Args []string `json:"args,omitempty"`
}

type RawChildView struct {
	ID   string `json:"id,omitempty"`
	Text string `json:"text"`
}

type ProxyTransportView struct {
	ID                    string `json:"id,omitempty"`
	DialTimeout           string `json:"dialTimeout,omitempty"`
	ReadTimeout           string `json:"readTimeout,omitempty"`
	WriteTimeout          string `json:"writeTimeout,omitempty"`
	TLS                   bool   `json:"tls,omitempty"`
	TLSServerName         string `json:"tlsServerName,omitempty"`
	TLSInsecureSkipVerify bool   `json:"tlsInsecureSkipVerify,omitempty"`
}

type FileServerView struct {
	Index  []string `json:"index,omitempty"`
	Browse bool     `json:"browse,omitempty"`
}

type HeaderBlockView struct {
	IsBlock bool       `json:"isBlock"`
	Ops     []HeaderOp `json:"ops"`
}

type RespondView struct {
	Body      string `json:"body,omitempty"`
	BodyQuote string `json:"bodyQuote,omitempty"`
	Status    string `json:"status,omitempty"`
}

// GlobalFileView represents the main Caddyfile (global options, snippets, imports, and fallback sites).
type GlobalFileView struct {
	HasGlobalBlock bool               `json:"hasGlobalBlock"`
	Email          string             `json:"email,omitempty"`
	EmailID        string             `json:"emailId,omitempty"`
	Logs           []GlobalLogView    `json:"logs,omitempty"`
	Metrics        GlobalMetricsView  `json:"metrics"`
	Servers        GlobalServersView  `json:"servers"`
	ExtraGlobal    []RawChildView     `json:"extraGlobal,omitempty"`
	Snippets       []SnippetView      `json:"snippets,omitempty"`
	Imports        []GlobalImportView `json:"imports,omitempty"`
	FallbackSites  []SiteBlockView    `json:"fallbackSites,omitempty"`
}

type GlobalLogView struct {
	ID          string   `json:"id,omitempty"`
	Name        string   `json:"name"` // e.g. "http_errors", "default", or ""
	OutputFile  string   `json:"outputFile,omitempty"`
	RollSize    string   `json:"rollSize,omitempty"`
	RollKeep    string   `json:"rollKeep,omitempty"`
	RollKeepFor string   `json:"rollKeepFor,omitempty"`
	Include     []string `json:"include,omitempty"`
	Exclude     []string `json:"exclude,omitempty"`
}

type GlobalMetricsView struct {
	ID      string `json:"id,omitempty"`
	Enabled bool   `json:"enabled"`
	PerHost bool   `json:"perHost,omitempty"`
}

type GlobalServersView struct {
	ID              string   `json:"id,omitempty"`
	Enabled         bool     `json:"enabled"`
	TrustedMode     string   `json:"trustedMode,omitempty"` // "combine", "cloudflare", "static", "none", "raw"
	UseCloudflare   bool     `json:"useCloudflare,omitempty"`
	StaticRanges    []string `json:"staticRanges,omitempty"`
	ClientIPHeaders []string `json:"clientIpHeaders,omitempty"`
	RawBlock        string   `json:"rawBlock,omitempty"`
}

type SnippetView struct {
	ID   string `json:"id,omitempty"`
	Name string `json:"name"`
	Body string `json:"body"`
}

type GlobalImportView struct {
	ID      string   `json:"id,omitempty"`
	Pattern string   `json:"pattern"`
	Args    []string `json:"args,omitempty"`
}

// ParseSiteFile parses a site file into a SiteFileView.
func ParseSiteFile(path, src string) (*SiteFileView, error) {
	doc, err := Parse(src)
	if err != nil {
		return nil, err
	}
	view := ExtractSiteFileView(doc)
	if doc.Disabled {
		view.EffectiveRaw = doc.EffectiveSource
		diff := ComputeFileDiff(path, src, doc.EffectiveSource, 3)
		view.EnableDiff = diff.Unified
	}
	return view, nil
}

// ExtractSiteFileView extracts structured SiteFileView from a parsed Document.
func ExtractSiteFileView(doc *Document) *SiteFileView {
	eff := doc.EffectiveSource
	var blocks []SiteBlockView
	for _, item := range doc.Items {
		if item.Kind == TopSite {
			blocks = append(blocks, extractSiteBlock(eff, item))
		}
	}
	v := &SiteFileView{
		Disabled: doc.Disabled,
		Blocks:   blocks,
	}
	normalizeSiteFileView(v)
	return v
}

func extractSiteBlock(src string, item *TopItem) SiteBlockView {
	sb := SiteBlockView{
		ID:        item.ID,
		Addresses: ParseSiteAddresses(item.HeaderTokens),
		TLS:       TLSSetting{Mode: "auto"},
	}

	for _, d := range item.Directives {
		// Site-level singleton settings (only consume first occurrence so duplicates stay safe in Entries)
		if d.Name == "import" && !d.HasBlock && len(d.Args) == 2 && d.Args[0].Value == "common" && !sb.CommonLog.Enabled {
			sb.CommonLog = CommonLogSetting{
				ID:      d.ID,
				Enabled: true,
				LogName: d.Args[1].Value,
			}
			continue
		}
		if d.Name == "tls" && sb.TLS.ID == "" {
			sb.TLS = extractTLS(src, d)
			continue
		}
		if d.Name == "root" && !d.HasBlock && len(d.Args) >= 1 && !sb.Root.Enabled {
			matcher := "*"
			pathVal := d.Args[0].Value
			if len(d.Args) >= 2 {
				matcher = d.Args[0].Value
				pathVal = d.Args[1].Value
			}
			sb.Root = RootSetting{
				ID:      d.ID,
				Enabled: true,
				Matcher: matcher,
				Path:    pathVal,
			}
			continue
		}
		if d.Name == "encode" && !d.HasBlock && len(d.Args) >= 1 && !sb.Encode.Enabled {
			var algos []string
			for _, a := range d.Args {
				algos = append(algos, a.Value)
			}
			sb.Encode = EncodeSetting{
				ID:         d.ID,
				Enabled:    true,
				Algorithms: algos,
			}
			continue
		}
		if d.Name == "request_body" && d.HasBlock && len(d.Children) == 1 &&
			d.Children[0].Name == "max_size" && len(d.Children[0].Args) == 1 && !sb.RequestBody.Enabled {
			sb.RequestBody = RequestBodySetting{
				ID:      d.ID,
				Enabled: true,
				MaxSize: d.Children[0].Args[0].Value,
			}
			continue
		}
		if d.Name == "log" && len(d.Args) == 0 && d.HasBlock && !sb.CustomLog.Enabled {
			if cl, ok := tryExtractSiteLog(d); ok {
				sb.CustomLog = cl
				continue
			}
		}

		sb.Entries = append(sb.Entries, extractRouteEntry(src, d))
	}

	return sb
}

func extractTLS(src string, d *Directive) TLSSetting {
	if !d.HasBlock && len(d.Args) == 1 && d.Args[0].Value == "internal" {
		return TLSSetting{
			ID:   d.ID,
			Mode: "internal",
		}
	}
	if !d.HasBlock && len(d.Args) == 2 {
		return TLSSetting{
			ID:       d.ID,
			Mode:     "custom_files",
			CertFile: d.Args[0].Value,
			KeyFile:  d.Args[1].Value,
		}
	}
	return TLSSetting{
		ID:   d.ID,
		Mode: "raw",
		Raw:  src[d.Span[0]:d.Span[1]],
	}
}

func tryExtractSiteLog(d *Directive) (CustomLogSetting, bool) {
	if len(d.Children) != 1 {
		return CustomLogSetting{}, false
	}
	out := d.Children[0]
	if out.Name != "output" || len(out.Args) != 2 || out.Args[0].Value != "file" {
		return CustomLogSetting{}, false
	}
	cl := CustomLogSetting{
		ID:         d.ID,
		Enabled:    true,
		OutputFile: out.Args[1].Value,
	}
	for _, ch := range out.Children {
		if ch.Name == "roll_size" && len(ch.Args) == 1 && !ch.HasBlock {
			cl.RollSize = ch.Args[0].Value
		} else if ch.Name == "roll_keep" && len(ch.Args) == 1 && !ch.HasBlock {
			cl.RollKeep = ch.Args[0].Value
		} else {
			return CustomLogSetting{}, false
		}
	}
	return cl, true
}

func isMatcherToken(val string) bool {
	return val == "*" || strings.HasPrefix(val, "/") || strings.HasPrefix(val, "@")
}

func extractRouteEntry(src string, d *Directive) RouteEntryView {
	// Named matcher '@name ...'
	if strings.HasPrefix(d.Name, "@") {
		nm := &NamedMatcherView{
			Name: d.Name,
		}
		if d.HasBlock {
			nm.Type = "block"
			nm.RawBlock = src[d.Span[0]:d.Span[1]]
		} else if len(d.Args) > 0 {
			nm.Type = d.Args[0].Value
			for _, a := range d.Args[1:] {
				nm.Args = append(nm.Args, a.Value)
			}
		} else {
			nm.Type = "other"
		}
		return RouteEntryView{
			ID:         d.ID,
			Kind:       "matcher",
			MatcherDef: nm,
		}
	}

	switch d.Name {
	case "handle", "handle_path":
		if d.HasBlock && len(d.Args) <= 1 {
			matcher := ""
			if len(d.Args) == 1 {
				matcher = d.Args[0].Value
			}
			var children []RouteEntryView
			for _, ch := range d.Children {
				children = append(children, extractRouteEntry(src, ch))
			}
			return RouteEntryView{
				ID:       d.ID,
				Kind:     d.Name,
				Matcher:  matcher,
				Children: children,
			}
		}

	case "reverse_proxy":
		if rp, matcher, ok := tryExtractReverseProxy(src, d); ok {
			return RouteEntryView{
				ID:      d.ID,
				Kind:    "reverse_proxy",
				Matcher: matcher,
				Proxy:   rp,
			}
		}

	case "import":
		if !d.HasBlock && len(d.Args) >= 1 {
			var args []string
			for _, a := range d.Args[1:] {
				args = append(args, a.Value)
			}
			return RouteEntryView{
				ID:         d.ID,
				Kind:       "import",
				ImportName: d.Args[0].Value,
				ImportArgs: args,
			}
		}

	case "file_server":
		if fs, matcher, ok := tryExtractFileServer(d); ok {
			return RouteEntryView{
				ID:         d.ID,
				Kind:       "file_server",
				Matcher:    matcher,
				FileServer: fs,
			}
		}

	case "try_files":
		if !d.HasBlock && len(d.Args) >= 1 {
			var paths []string
			for _, a := range d.Args {
				paths = append(paths, a.Value)
			}
			return RouteEntryView{
				ID:       d.ID,
				Kind:     "try_files",
				TryFiles: paths,
			}
		}

	case "rewrite":
		if !d.HasBlock && (len(d.Args) == 1 || len(d.Args) == 2) {
			matcher := "*"
			to := d.Args[0].Value
			if len(d.Args) == 2 {
				matcher = d.Args[0].Value
				to = d.Args[1].Value
			}
			return RouteEntryView{
				ID:        d.ID,
				Kind:      "rewrite",
				Matcher:   matcher,
				RewriteTo: to,
			}
		}

	case "redir":
		if !d.HasBlock && len(d.Args) >= 1 && len(d.Args) <= 3 {
			idx := 0
			matcher := ""
			if len(d.Args) >= 2 && isMatcherToken(d.Args[0].Value) && !strings.Contains(d.Args[0].Value, "://") {
				// Disambiguate 'redir /new 302' vs 'redir @m https://...'
				if strings.HasPrefix(d.Args[0].Value, "@") || d.Args[0].Value == "*" || len(d.Args) == 3 {
					matcher = d.Args[0].Value
					idx = 1
				}
			}
			to := d.Args[idx].Value
			code := ""
			if idx+1 < len(d.Args) {
				code = d.Args[idx+1].Value
			}
			return RouteEntryView{
				ID:        d.ID,
				Kind:      "redir",
				Matcher:   matcher,
				RedirTo:   to,
				RedirCode: code,
			}
		}

	case "header":
		if hb, matcher, ok := tryExtractHeader(d); ok {
			return RouteEntryView{
				ID:      d.ID,
				Kind:    "header",
				Matcher: matcher,
				Header:  hb,
			}
		}

	case "respond":
		if !d.HasBlock && len(d.Args) <= 3 {
			if rv, matcher, ok := tryExtractRespond(d); ok {
				return RouteEntryView{
					ID:      d.ID,
					Kind:    "respond",
					Matcher: matcher,
					Respond: rv,
				}
			}
		}

	case "metrics":
		if !d.HasBlock && len(d.Args) <= 1 {
			matcher := ""
			if len(d.Args) == 1 {
				matcher = d.Args[0].Value
			}
			return RouteEntryView{
				ID:      d.ID,
				Kind:    "metrics",
				Matcher: matcher,
			}
		}
	}

	return RouteEntryView{
		ID:      d.ID,
		Kind:    "raw",
		RawName: d.Name,
		RawText: src[d.Span[0]:d.Span[1]],
	}
}

func parseHeaderOpTokens(id string, fieldTok Token, valTokens []Token) (HeaderOp, bool) {
	rawField := fieldTok.Value
	op := "set"
	field := rawField
	if strings.HasPrefix(rawField, "-") && len(rawField) > 1 {
		op = "delete"
		field = rawField[1:]
	} else if strings.HasPrefix(rawField, "+") && len(rawField) > 1 {
		op = "add"
		field = rawField[1:]
	}
	if op == "delete" && len(valTokens) == 0 {
		return HeaderOp{ID: id, Op: op, Field: field}, true
	}
	if len(valTokens) == 1 {
		return HeaderOp{
			ID:    id,
			Op:    op,
			Field: field,
			Value: valTokens[0].Value,
			Quote: valTokens[0].Quote,
		}, true
	}
	if len(valTokens) > 1 {
		var parts []string
		for _, vt := range valTokens {
			parts = append(parts, vt.Value)
		}
		return HeaderOp{
			ID:    id,
			Op:    op,
			Field: field,
			Value: strings.Join(parts, " "),
		}, true
	}
	return HeaderOp{}, false
}

func tryExtractReverseProxy(src string, d *Directive) (*ReverseProxyView, string, bool) {
	if len(d.Args) == 0 {
		return nil, "", false
	}
	idx := 0
	matcher := ""
	if len(d.Args) >= 2 && (strings.HasPrefix(d.Args[0].Value, "@") || strings.HasPrefix(d.Args[0].Value, "/") || d.Args[0].Value == "*") {
		matcher = d.Args[0].Value
		idx = 1
	}
	var upstreams []string
	for _, a := range d.Args[idx:] {
		upstreams = append(upstreams, a.Value)
	}
	if len(upstreams) == 0 {
		return nil, "", false
	}

	rp := &ReverseProxyView{
		Upstreams: upstreams,
	}

	for _, ch := range d.Children {
		switch ch.Name {
		case "import":
			if !ch.HasBlock && len(ch.Args) >= 1 {
				var args []string
				for _, a := range ch.Args[1:] {
					args = append(args, a.Value)
				}
				rp.Imports = append(rp.Imports, SnippetCallView{
					ID:   ch.ID,
					Name: ch.Args[0].Value,
					Args: args,
				})
				continue
			}
		case "header_up":
			if !ch.HasBlock && len(ch.Args) >= 1 {
				if hop, ok := parseHeaderOpTokens(ch.ID, ch.Args[0], ch.Args[1:]); ok {
					rp.HeadersUp = append(rp.HeadersUp, hop)
					continue
				}
			}
		case "header_down":
			if !ch.HasBlock && len(ch.Args) >= 1 {
				if hop, ok := parseHeaderOpTokens(ch.ID, ch.Args[0], ch.Args[1:]); ok {
					rp.HeadersDown = append(rp.HeadersDown, hop)
					continue
				}
			}
		case "flush_interval":
			if !ch.HasBlock && len(ch.Args) == 1 && rp.FlushInterval == "" {
				rp.FlushInterval = ch.Args[0].Value
				continue
			}
		case "stream_close_delay":
			if !ch.HasBlock && len(ch.Args) == 1 && rp.StreamCloseDelay == "" {
				rp.StreamCloseDelay = ch.Args[0].Value
				continue
			}
		case "transport":
			if ch.HasBlock && len(ch.Args) == 1 && ch.Args[0].Value == "http" && rp.Transport == nil {
				if tr, ok := tryExtractTransportHTTP(ch); ok {
					rp.Transport = tr
					continue
				}
			}
		}
		rp.ExtraRaw = append(rp.ExtraRaw, RawChildView{
			ID:   ch.ID,
			Text: src[ch.Span[0]:ch.Span[1]],
		})
	}

	return rp, matcher, true
}

func tryExtractTransportHTTP(d *Directive) (*ProxyTransportView, bool) {
	tr := &ProxyTransportView{ID: d.ID}
	for _, ch := range d.Children {
		if ch.HasBlock {
			return nil, false
		}
		switch ch.Name {
		case "dial_timeout":
			if len(ch.Args) != 1 {
				return nil, false
			}
			tr.DialTimeout = ch.Args[0].Value
		case "read_timeout":
			if len(ch.Args) != 1 {
				return nil, false
			}
			tr.ReadTimeout = ch.Args[0].Value
		case "write_timeout":
			if len(ch.Args) != 1 {
				return nil, false
			}
			tr.WriteTimeout = ch.Args[0].Value
		case "tls":
			if len(ch.Args) != 0 {
				return nil, false
			}
			tr.TLS = true
		case "tls_server_name":
			if len(ch.Args) != 1 {
				return nil, false
			}
			tr.TLSServerName = ch.Args[0].Value
		case "tls_insecure_skip_verify":
			if len(ch.Args) != 0 {
				return nil, false
			}
			tr.TLSInsecureSkipVerify = true
		default:
			return nil, false
		}
	}
	return tr, true
}

func tryExtractFileServer(d *Directive) (*FileServerView, string, bool) {
	matcher := ""
	if len(d.Args) == 1 && isMatcherToken(d.Args[0].Value) {
		matcher = d.Args[0].Value
	} else if len(d.Args) == 1 && d.Args[0].Value == "browse" && !d.HasBlock {
		return &FileServerView{Browse: true}, "", true
	} else if len(d.Args) > 0 {
		return nil, "", false
	}

	fs := &FileServerView{}
	for _, ch := range d.Children {
		if ch.HasBlock {
			return nil, "", false
		}
		switch ch.Name {
		case "index":
			for _, a := range ch.Args {
				fs.Index = append(fs.Index, a.Value)
			}
		case "browse":
			if len(ch.Args) != 0 {
				return nil, "", false
			}
			fs.Browse = true
		default:
			return nil, "", false
		}
	}
	return fs, matcher, true
}

func tryExtractHeader(d *Directive) (*HeaderBlockView, string, bool) {
	if d.HasBlock {
		matcher := ""
		if len(d.Args) == 1 && isMatcherToken(d.Args[0].Value) {
			matcher = d.Args[0].Value
		} else if len(d.Args) > 0 {
			return nil, "", false
		}
		var ops []HeaderOp
		for _, ch := range d.Children {
			if ch.HasBlock {
				return nil, "", false
			}
			fieldTok := ch.NameToken
			hop, ok := parseHeaderOpTokens(ch.ID, fieldTok, ch.Args)
			if !ok {
				return nil, "", false
			}
			ops = append(ops, hop)
		}
		return &HeaderBlockView{IsBlock: true, Ops: ops}, matcher, true
	}

	if len(d.Args) == 0 {
		return nil, "", false
	}
	idx := 0
	matcher := ""
	if isMatcherToken(d.Args[0].Value) && len(d.Args) >= 2 {
		matcher = d.Args[0].Value
		idx = 1
	}
	hop, ok := parseHeaderOpTokens(d.ID, d.Args[idx], d.Args[idx+1:])
	if !ok {
		return nil, "", false
	}
	return &HeaderBlockView{IsBlock: false, Ops: []HeaderOp{hop}}, matcher, true
}

func isStatusCode(s string) bool {
	if len(s) != 3 {
		return false
	}
	for i := 0; i < 3; i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func tryExtractRespond(d *Directive) (*RespondView, string, bool) {
	args := d.Args
	matcher := ""
	if len(args) >= 1 && isMatcherToken(args[0].Value) && args[0].Quote == "" {
		matcher = args[0].Value
		args = args[1:]
	}
	rv := &RespondView{}
	if len(args) == 0 {
		return rv, matcher, true
	}
	if len(args) == 1 {
		if args[0].Quote == "" && isStatusCode(args[0].Value) {
			rv.Status = args[0].Value
		} else {
			rv.Body = args[0].Value
			rv.BodyQuote = args[0].Quote
		}
		return rv, matcher, true
	}
	if len(args) == 2 {
		rv.Body = args[0].Value
		rv.BodyQuote = args[0].Quote
		rv.Status = args[1].Value
		return rv, matcher, true
	}
	return nil, "", false
}

// ParseGlobalFile parses the main Caddyfile into a GlobalFileView.
func ParseGlobalFile(src string) (*GlobalFileView, error) {
	doc, err := Parse(src)
	if err != nil {
		return nil, err
	}
	return ExtractGlobalFileView(doc), nil
}

// ExtractGlobalFileView extracts GlobalFileView from a parsed Document.
func ExtractGlobalFileView(doc *Document) *GlobalFileView {
	src := doc.EffectiveSource
	gv := &GlobalFileView{}

	for _, item := range doc.Items {
		switch item.Kind {
		case TopGlobal:
			gv.HasGlobalBlock = true
			for _, d := range item.Directives {
				switch d.Name {
				case "email":
					if !d.HasBlock && len(d.Args) == 1 && gv.EmailID == "" {
						gv.EmailID = d.ID
						gv.Email = d.Args[0].Value
						continue
					}
				case "log":
					if gl, ok := tryExtractGlobalLog(d); ok {
						gv.Logs = append(gv.Logs, gl)
						continue
					}
				case "metrics":
					if gm, ok := tryExtractGlobalMetrics(d); ok && gv.Metrics.ID == "" {
						gv.Metrics = gm
						continue
					}
				case "servers":
					if gs, ok := tryExtractGlobalServers(src, d); ok && gv.Servers.ID == "" {
						gv.Servers = gs
						continue
					}
				}
				gv.ExtraGlobal = append(gv.ExtraGlobal, RawChildView{
					ID:   d.ID,
					Text: src[d.Span[0]:d.Span[1]],
				})
			}

		case TopSnippet:
			bodyStart := item.OpenBrace.End
			bodyEnd := item.CloseBrace.Start
			body := strings.Trim(src[bodyStart:bodyEnd], "\r\n")
			// Dedent one leading tab per line for clean editing in snippet textarea
			lines := strings.Split(body, "\n")
			for i, l := range lines {
				if strings.HasPrefix(l, "\t") {
					lines[i] = l[1:]
				} else if strings.HasPrefix(l, "    ") {
					lines[i] = l[4:]
				}
			}
			gv.Snippets = append(gv.Snippets, SnippetView{
				ID:   item.ID,
				Name: item.SnippetName,
				Body: strings.Join(lines, "\n"),
			})

		case TopImport:
			if len(item.HeaderTokens) >= 2 {
				var args []string
				for _, t := range item.HeaderTokens[2:] {
					args = append(args, t.Value)
				}
				gv.Imports = append(gv.Imports, GlobalImportView{
					ID:      item.ID,
					Pattern: item.HeaderTokens[1].Value,
					Args:    args,
				})
			}

		case TopSite:
			gv.FallbackSites = append(gv.FallbackSites, extractSiteBlock(src, item))
		}
	}

	normalizeGlobalFileView(gv)
	return gv
}

func tryExtractGlobalLog(d *Directive) (GlobalLogView, bool) {
	if !d.HasBlock || len(d.Args) > 1 {
		return GlobalLogView{}, false
	}
	name := ""
	if len(d.Args) == 1 {
		name = d.Args[0].Value
	}
	gl := GlobalLogView{
		ID:   d.ID,
		Name: name,
	}
	for _, ch := range d.Children {
		switch ch.Name {
		case "output":
			if len(ch.Args) == 2 && ch.Args[0].Value == "file" {
				gl.OutputFile = ch.Args[1].Value
				for _, sub := range ch.Children {
					if sub.HasBlock || len(sub.Args) != 1 {
						return GlobalLogView{}, false
					}
					switch sub.Name {
					case "roll_size":
						gl.RollSize = sub.Args[0].Value
					case "roll_keep":
						gl.RollKeep = sub.Args[0].Value
					case "roll_keep_for":
						gl.RollKeepFor = sub.Args[0].Value
					default:
						return GlobalLogView{}, false
					}
				}
			} else {
				return GlobalLogView{}, false
			}
		case "include":
			if ch.HasBlock {
				return GlobalLogView{}, false
			}
			for _, a := range ch.Args {
				gl.Include = append(gl.Include, a.Value)
			}
		case "exclude":
			if ch.HasBlock {
				return GlobalLogView{}, false
			}
			for _, a := range ch.Args {
				gl.Exclude = append(gl.Exclude, a.Value)
			}
		default:
			return GlobalLogView{}, false
		}
	}
	return gl, true
}

func tryExtractGlobalMetrics(d *Directive) (GlobalMetricsView, bool) {
	if len(d.Args) > 0 {
		return GlobalMetricsView{}, false
	}
	gm := GlobalMetricsView{
		ID:      d.ID,
		Enabled: true,
	}
	for _, ch := range d.Children {
		if ch.Name == "per_host" && !ch.HasBlock && len(ch.Args) == 0 {
			gm.PerHost = true
		} else {
			return GlobalMetricsView{}, false
		}
	}
	return gm, true
}

func tryExtractGlobalServers(src string, d *Directive) (GlobalServersView, bool) {
	if !d.HasBlock || len(d.Args) > 0 {
		return GlobalServersView{}, false
	}
	gs := GlobalServersView{
		ID:          d.ID,
		Enabled:     true,
		TrustedMode: "none",
	}
	for _, ch := range d.Children {
		switch ch.Name {
		case "client_ip_headers":
			if ch.HasBlock {
				return GlobalServersView{}, false
			}
			for _, a := range ch.Args {
				gs.ClientIPHeaders = append(gs.ClientIPHeaders, a.Value)
			}
		case "trusted_proxies":
			if len(ch.Args) >= 1 && ch.Args[0].Value == "combine" && ch.HasBlock {
				gs.TrustedMode = "combine"
				for _, sub := range ch.Children {
					if sub.Name == "cloudflare" && !sub.HasBlock && len(sub.Args) == 0 {
						gs.UseCloudflare = true
					} else if sub.Name == "static" && !sub.HasBlock {
						for _, a := range sub.Args {
							gs.StaticRanges = append(gs.StaticRanges, a.Value)
						}
					} else {
						gs.TrustedMode = "raw"
						gs.RawBlock = src[d.Span[0]:d.Span[1]]
						return gs, true
					}
				}
			} else if len(ch.Args) == 1 && ch.Args[0].Value == "cloudflare" && !ch.HasBlock {
				gs.TrustedMode = "cloudflare"
				gs.UseCloudflare = true
			} else if len(ch.Args) >= 1 && ch.Args[0].Value == "static" && !ch.HasBlock {
				gs.TrustedMode = "static"
				for _, a := range ch.Args[1:] {
					gs.StaticRanges = append(gs.StaticRanges, a.Value)
				}
			} else {
				gs.TrustedMode = "raw"
				gs.RawBlock = src[d.Span[0]:d.Span[1]]
				return gs, true
			}
		default:
			gs.TrustedMode = "raw"
			gs.RawBlock = src[d.Span[0]:d.Span[1]]
			return gs, true
		}
	}
	return gs, true
}

func normalizeStrings(s []string) []string {
	if len(s) == 0 {
		return nil
	}
	return s
}

func normalizeSiteFileView(v *SiteFileView) {
	v.EffectiveRaw = ""
	v.EnableDiff = ""
	if len(v.Blocks) == 0 {
		v.Blocks = nil
	}
	for i := range v.Blocks {
		normalizeSiteBlock(&v.Blocks[i])
	}
}

func normalizeSiteBlock(b *SiteBlockView) {
	b.Addresses = normalizeStrings(b.Addresses)
	if b.TLS.Mode == "" {
		b.TLS.Mode = "auto"
	}
	b.Encode.Algorithms = normalizeStrings(b.Encode.Algorithms)
	if len(b.Entries) == 0 {
		b.Entries = nil
	}
	for i := range b.Entries {
		normalizeRouteEntry(&b.Entries[i])
	}
}

func normalizeRouteEntry(e *RouteEntryView) {
	if len(e.Children) == 0 {
		e.Children = nil
	}
	for i := range e.Children {
		normalizeRouteEntry(&e.Children[i])
	}
	if e.MatcherDef != nil {
		e.MatcherDef.Args = normalizeStrings(e.MatcherDef.Args)
	}
	if e.Proxy != nil {
		e.Proxy.Upstreams = normalizeStrings(e.Proxy.Upstreams)
		if len(e.Proxy.Imports) == 0 {
			e.Proxy.Imports = nil
		} else {
			for i := range e.Proxy.Imports {
				e.Proxy.Imports[i].Args = normalizeStrings(e.Proxy.Imports[i].Args)
			}
		}
		if len(e.Proxy.HeadersUp) == 0 {
			e.Proxy.HeadersUp = nil
		}
		if len(e.Proxy.HeadersDown) == 0 {
			e.Proxy.HeadersDown = nil
		}
		if len(e.Proxy.ExtraRaw) == 0 {
			e.Proxy.ExtraRaw = nil
		}
		if e.Proxy.Transport != nil {
			t := e.Proxy.Transport
			if t.DialTimeout == "" && t.ReadTimeout == "" && t.WriteTimeout == "" &&
				!t.TLS && t.TLSServerName == "" && !t.TLSInsecureSkipVerify {
				e.Proxy.Transport = nil
			}
		}
	}
	e.ImportArgs = normalizeStrings(e.ImportArgs)
	if e.FileServer != nil {
		e.FileServer.Index = normalizeStrings(e.FileServer.Index)
	}
	e.TryFiles = normalizeStrings(e.TryFiles)
	if e.Header != nil && len(e.Header.Ops) == 0 {
		e.Header.Ops = nil
	}
}

func normalizeGlobalFileView(g *GlobalFileView) {
	if len(g.Logs) == 0 {
		g.Logs = nil
	}
	for i := range g.Logs {
		g.Logs[i].Include = normalizeStrings(g.Logs[i].Include)
		g.Logs[i].Exclude = normalizeStrings(g.Logs[i].Exclude)
	}
	g.Servers.StaticRanges = normalizeStrings(g.Servers.StaticRanges)
	g.Servers.ClientIPHeaders = normalizeStrings(g.Servers.ClientIPHeaders)
	if len(g.ExtraGlobal) == 0 {
		g.ExtraGlobal = nil
	}
	if len(g.Snippets) == 0 {
		g.Snippets = nil
	}
	if len(g.Imports) == 0 {
		g.Imports = nil
	} else {
		for i := range g.Imports {
			g.Imports[i].Args = normalizeStrings(g.Imports[i].Args)
		}
	}
	if len(g.FallbackSites) == 0 {
		g.FallbackSites = nil
	}
	for i := range g.FallbackSites {
		normalizeSiteBlock(&g.FallbackSites[i])
	}
}
