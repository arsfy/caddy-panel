package panel

import (
	"strings"
	"testing"

	"caddy-panel/internal/caddyfile"
)

func TestBuildNewSiteTemplateProxyRoundTrip(t *testing.T) {
	proxy := &caddyfile.ReverseProxyView{
		Upstreams: []string{" https://backend.internal:8443 ", ""},
		HeadersUp: []caddyfile.HeaderOp{
			{ID: "stale", Op: "set", Field: "Host", Value: "{upstream_hostport}"},
			{Op: "set", Field: "X-Real-IP", Value: "{remote_host}"},
			{Op: "set", Field: "  ", Value: "ignored"},
			{Op: "delete", Field: "X-Debug"},
		},
		FlushInterval: "-1",
		Transport:     &caddyfile.ProxyTransportView{ID: "stale", TLSServerName: "backend.internal", TLSInsecureSkipVerify: true},
		ExtraRaw:      []caddyfile.RawChildView{{Text: "evil }"}},
	}
	src := buildNewSiteTemplate("app.example.com", []string{"app.example.com"}, "proxy", "", "", "", proxy)

	if strings.Contains(src, "bt_proxy") {
		t.Fatalf("template must not reference bt_proxy:\n%s", src)
	}
	if strings.Contains(src, "evil") || strings.Contains(src, "ignored") {
		t.Fatalf("template must drop raw passthrough and empty header rules:\n%s", src)
	}

	sv, err := caddyfile.ParseSiteFile("sites/app.example.com.caddy", src)
	if err != nil {
		t.Fatalf("parse generated template: %v\n%s", err, src)
	}
	if len(sv.Blocks) != 1 || len(sv.Blocks[0].Entries) != 1 {
		t.Fatalf("unexpected blocks/entries: %+v", sv.Blocks)
	}
	handle := sv.Blocks[0].Entries[0]
	if handle.Kind != "handle" || len(handle.Children) != 1 {
		t.Fatalf("expected handle with one child, got %+v", handle)
	}
	rp := handle.Children[0]
	if rp.Kind != "reverse_proxy" || rp.Proxy == nil {
		t.Fatalf("expected native reverse_proxy entry, got %+v", rp)
	}
	if got := rp.Proxy.Upstreams; len(got) != 1 || got[0] != "https://backend.internal:8443" {
		t.Fatalf("upstreams = %v", got)
	}
	if len(rp.Proxy.HeadersUp) != 3 || rp.Proxy.HeadersUp[0].Field != "Host" || rp.Proxy.HeadersUp[0].Value != "{upstream_hostport}" {
		t.Fatalf("headersUp = %+v", rp.Proxy.HeadersUp)
	}
	if rp.Proxy.FlushInterval != "-1" {
		t.Fatalf("flushInterval = %q", rp.Proxy.FlushInterval)
	}
	tr := rp.Proxy.Transport
	if tr == nil || tr.TLSServerName != "backend.internal" || !tr.TLSInsecureSkipVerify {
		t.Fatalf("transport = %+v", tr)
	}
	if len(rp.Proxy.ExtraRaw) != 0 {
		t.Fatalf("unexpected extra raw: %+v", rp.Proxy.ExtraRaw)
	}
}

func TestBuildNewSiteTemplateProxyDefaults(t *testing.T) {
	src := buildNewSiteTemplate("a.example.com", []string{"a.example.com"}, "proxy", "127.0.0.1:3000", "", "", nil)
	want := "\thandle {\n\t\treverse_proxy 127.0.0.1:3000\n\t}\n"
	if !strings.Contains(src, want) {
		t.Fatalf("expected plain reverse_proxy block %q in:\n%s", want, src)
	}
}
