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
		FlushInterval:    "-1",
		StreamCloseDelay: " 5m ",
		Transport:        &caddyfile.ProxyTransportView{ID: "stale", TLSServerName: "backend.internal", TLSInsecureSkipVerify: true},
		ExtraRaw:         []caddyfile.RawChildView{{Text: "evil }"}},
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
	if rp.Proxy.FlushInterval != "-1" || rp.Proxy.StreamCloseDelay != "5m" {
		t.Fatalf("flushInterval = %q, streamCloseDelay = %q", rp.Proxy.FlushInterval, rp.Proxy.StreamCloseDelay)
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
	want := "\thandle {\n" +
		"\t\treverse_proxy 127.0.0.1:3000 {\n" +
		"\t\t\theader_up X-Real-IP {client_ip}\n" +
		"\t\t\theader_up X-Forwarded-For {client_ip}\n" +
		"\t\t\tflush_interval -1\n" +
		"\t\t\tstream_close_delay 5m\n" +
		"\t\t}\n" +
		"\t}\n"
	if !strings.Contains(src, want) {
		t.Fatalf("expected default reverse_proxy block %q in:\n%s", want, src)
	}
}

func TestReverseProxyStreamCloseDelayPatch(t *testing.T) {
	src := "a.example.com {\n\t# keep me\n\treverse_proxy 127.0.0.1:3000 {\n\t\tflush_interval -1\n\t}\n}\n"
	sv, err := caddyfile.ParseSiteFile("sites/a.caddy", src)
	if err != nil {
		t.Fatal(err)
	}
	rp := sv.Blocks[0].Entries[0].Proxy
	if rp == nil || rp.StreamCloseDelay != "" {
		t.Fatalf("unexpected proxy view: %+v", rp)
	}

	// Add
	rp.StreamCloseDelay = "5m"
	added, err := caddyfile.ApplySiteUpdate(src, *sv)
	if err != nil {
		t.Fatal(err)
	}
	want := "a.example.com {\n\t# keep me\n\treverse_proxy 127.0.0.1:3000 {\n\t\tflush_interval -1\n\t\tstream_close_delay 5m\n\t}\n}\n"
	if added != want {
		t.Fatalf("add:\n got %q\nwant %q", added, want)
	}

	// Change, then remove
	sv2, _ := caddyfile.ParseSiteFile("sites/a.caddy", added)
	if got := sv2.Blocks[0].Entries[0].Proxy.StreamCloseDelay; got != "5m" {
		t.Fatalf("parsed streamCloseDelay = %q", got)
	}
	sv2.Blocks[0].Entries[0].Proxy.StreamCloseDelay = "1h"
	changed, err := caddyfile.ApplySiteUpdate(added, *sv2)
	if err != nil || !strings.Contains(changed, "stream_close_delay 1h\n") {
		t.Fatalf("change: %v\n%s", err, changed)
	}
	sv3, _ := caddyfile.ParseSiteFile("sites/a.caddy", changed)
	sv3.Blocks[0].Entries[0].Proxy.StreamCloseDelay = ""
	removed, err := caddyfile.ApplySiteUpdate(changed, *sv3)
	if err != nil || removed != src {
		t.Fatalf("remove: %v\n got %q\nwant %q", err, removed, src)
	}
}
