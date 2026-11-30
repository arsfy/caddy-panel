package caddyfile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	redirectSite = `http://www.example.test {
	redir https://example.test 302
}

http://example.test {
	root * /srv/example
	handle /img/* {
		reverse_proxy 127.0.0.1:8080 {
			header_up X-Forwarded-Proto https
			header_up Host origin.example.test
		}
	}
	handle {
		try_files {path} /index.html
		import fs
	}
}
`
	apiSite = `http://api.example.test {
	handle /logout {
		respond ` + "`{\"status\": \"ok\"}`" + ` 200
	}
	handle /api/* {
		@backend path /api/items
		handle @backend {
			# Preserve this comment when changing the upstream.
			reverse_proxy 127.0.0.1:8080 {
				header_up Host origin.example.test
			}
		}
	}
}
`
	streamSite = `http://stream.example.test {
	@video path *.mp4
	handle @video {
		# Allow the player to request video segments.
		header Access-Control-Allow-Origin https://player.example.test
		file_server
	}
}
`
	disabledSite = `# http://disabled.example.test {
# 	# Keep this comment when enabling the site.
# 	reverse_proxy 127.0.0.1:8080
# }
`
)

func TestSeedAndSiteFilesByteIdenticalRoundTrip(t *testing.T) {
	mainBytes, err := os.ReadFile(filepath.Join("..", "..", "Caddyfile"))
	if err != nil {
		t.Fatalf("read Caddyfile: %v", err)
	}
	mainSrc := string(mainBytes)

	gv, err := ParseGlobalFile(mainSrc)
	if err != nil {
		t.Fatalf("ParseGlobalFile: %v", err)
	}
	if len(gv.Imports) != 1 || gv.Imports[0].Pattern != "sites/*.caddy" {
		t.Fatalf("expected the seed to import newly created sites, got %+v", gv.Imports)
	}

	// Simulate HTTP JSON round-trip
	gvJSON, err := json.Marshal(gv)
	if err != nil {
		t.Fatalf("marshal gv: %v", err)
	}
	var gvRound GlobalFileView
	if err := json.Unmarshal(gvJSON, &gvRound); err != nil {
		t.Fatalf("unmarshal gv: %v", err)
	}
	mainOut, err := ApplyGlobalUpdate(mainSrc, gvRound)
	if err != nil {
		t.Fatalf("ApplyGlobalUpdate: %v", err)
	}
	if mainOut != mainSrc {
		t.Fatalf("Caddyfile round-trip mismatch!\ndiff:\n%s", ComputeFileDiff("Caddyfile", mainSrc, mainOut, 3).Unified)
	}

	for _, site := range []struct {
		name     string
		source   string
		disabled bool
	}{
		{name: "redirect", source: redirectSite},
		{name: "api", source: apiSite},
		{name: "stream", source: streamSite},
		{name: "disabled", source: disabledSite, disabled: true},
	} {
		t.Run(site.name, func(t *testing.T) {
			path := "sites/" + site.name + ".caddy"
			view, err := ParseSiteFile(path, site.source)
			if err != nil {
				t.Fatalf("ParseSiteFile: %v", err)
			}
			if len(view.Blocks) == 0 || view.Disabled != site.disabled || (site.disabled && view.EnableDiff == "") {
				t.Fatalf("unexpected parsed site: %+v", view)
			}
			for _, block := range view.Blocks {
				assertNoUnexpectedRaw(t, path, block.Entries)
			}
			data, err := json.Marshal(view)
			if err != nil {
				t.Fatalf("marshal site view: %v", err)
			}
			var roundTrip SiteFileView
			if err := json.Unmarshal(data, &roundTrip); err != nil {
				t.Fatalf("unmarshal site view: %v", err)
			}
			output, err := ApplySiteUpdate(site.source, roundTrip)
			if err != nil {
				t.Fatalf("ApplySiteUpdate: %v", err)
			}
			if output != site.source {
				t.Errorf("site round-trip mismatch:\n%s", ComputeFileDiff(path, site.source, output, 3).Unified)
			}
		})
	}
}

func assertNoUnexpectedRaw(t *testing.T, file string, entries []RouteEntryView) {
	t.Helper()
	for _, e := range entries {
		if e.Kind == "raw" {
			t.Errorf("file %s had unexpected fallback raw directive: %q (%s)", file, e.RawName, e.RawText)
		}
		assertNoUnexpectedRaw(t, file, e.Children)
	}
}

func TestSurgicalEditsPreserveCommentsAndOrder(t *testing.T) {
	redirectView, err := ParseSiteFile("sites/redirect.caddy", redirectSite)
	if err != nil {
		t.Fatal(err)
	}
	if len(redirectView.Blocks) != 2 {
		t.Fatalf("expected 2 blocks in redirect fixture, got %d", len(redirectView.Blocks))
	}
	// Change Block 0 redir status 302 -> 301, and Block 1 /img/* Host header
	redirectView.Blocks[0].Entries[0].RedirCode = "301"
	redirectView.Blocks[1].Entries[0].Children[0].Proxy.HeadersUp[1].Value = "cdn.example.test"
	redirectPatched, err := ApplySiteUpdate(redirectSite, *redirectView)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(redirectPatched, "redir https://example.test 301") {
		t.Fatalf("expected 301 redir in redirect fixture:\n%s", redirectPatched)
	}
	if !strings.Contains(redirectPatched, "header_up Host cdn.example.test") {
		t.Fatalf("expected updated Host header in redirect fixture:\n%s", redirectPatched)
	}
	if !strings.Contains(redirectPatched, "try_files {path} /index.html\n\t\timport fs") {
		t.Fatalf("expected untouched SPA fallback in redirect fixture:\n%s", redirectPatched)
	}

	// Edit the nested proxy while preserving the comment and backtick-quoted response.
	apiView, err := ParseSiteFile("sites/api.caddy", apiSite)
	if err != nil {
		t.Fatal(err)
	}
	apiHandle := &apiView.Blocks[0].Entries[1]
	apiHandle.Children[1].Children[0].Proxy.Upstreams = []string{"127.0.0.1:8081"}
	apiPatched, err := ApplySiteUpdate(apiSite, *apiView)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(apiPatched, "reverse_proxy 127.0.0.1:8081 {") {
		t.Fatalf("expected updated nested upstream:\n%s", apiPatched)
	}
	if !strings.Contains(apiPatched, "# Preserve this comment when changing the upstream.") {
		t.Fatalf("comment lost in api.caddy")
	}
	if !strings.Contains(apiPatched, "respond `{\"status\": \"ok\"}` 200") {
		t.Fatalf("backtick respond altered in api.caddy")
	}

	streamView, err := ParseSiteFile("sites/stream.caddy", streamSite)
	if err != nil {
		t.Fatal(err)
	}
	streamView.Blocks[0].Entries[1].Children[0].Header.Ops[0].Value = "https://new-player.example.test"
	streamPatched, err := ApplySiteUpdate(streamSite, *streamView)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(streamPatched, "Access-Control-Allow-Origin https://new-player.example.test") {
		t.Fatalf("expected updated CORS origin in stream:\n%s", streamPatched)
	}
	if !strings.Contains(streamPatched, "# Allow the player to request video segments.") {
		t.Fatalf("comment lost in stream.caddy")
	}

	disabledView, err := ParseSiteFile("sites/disabled.caddy", disabledSite)
	if err != nil {
		t.Fatal(err)
	}
	disabledView.Disabled = false
	enabledSite, err := ApplySiteUpdate(disabledSite, *disabledView)
	if err != nil {
		t.Fatal(err)
	}
	if strings.HasPrefix(strings.TrimSpace(enabledSite), "#") {
		t.Fatalf("expected uncommented site when enabled, got:\n%s", enabledSite)
	}
	if !strings.Contains(enabledSite, "\t# Keep this comment when enabling the site.") {
		t.Fatalf("expected inner comment preserved after enabling:\n%s", enabledSite)
	}
	// Re-disable and verify exact original bytes!
	disabledView2, err := ParseSiteFile("sites/disabled.caddy", enabledSite)
	if err != nil {
		t.Fatal(err)
	}
	disabledView2.Disabled = true
	redisabledSite, err := ApplySiteUpdate(enabledSite, *disabledView2)
	if err != nil {
		t.Fatal(err)
	}
	if redisabledSite != disabledSite {
		t.Fatalf("re-disabling the site did not restore exact bytes:\n%s",
			ComputeFileDiff("sites/disabled.caddy", disabledSite, redisabledSite, 3).Unified)
	}
}
