package caddyfile

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type Diagnostic struct {
	File    string `json:"file,omitempty"`
	Line    int    `json:"line,omitempty"`
	Message string `json:"message"`
	Raw     string `json:"raw"`
}

var (
	reAtFileLine    = regexp.MustCompile(`(?:,\s*|\s+)at\s+([^\s:]+):(\d+)\b`)
	reColonFileLine = regexp.MustCompile(`([^\s:]+\.(?:caddy|Caddyfile)|[^\s:]*Caddyfile):(\d+)(?::\s*(.*))?`)
)

// ParseDiagnostics extracts file, line number, and clean error message from Caddy CLI stderr/stdout.
func ParseDiagnostics(output string, tempDir string) []Diagnostic {
	trimmed := strings.TrimSpace(output)
	if trimmed == "" {
		return nil
	}

	cleanDir := ""
	if tempDir != "" {
		cleanDir = filepath.Clean(tempDir)
	}

	relativize := func(p string) string {
		cp := filepath.Clean(p)
		if cleanDir != "" && strings.HasPrefix(cp, cleanDir+string(filepath.Separator)) {
			rel, err := filepath.Rel(cleanDir, cp)
			if err == nil {
				return filepath.ToSlash(rel)
			}
		}
		return filepath.ToSlash(p)
	}

	var diags []Diagnostic
	for _, line := range strings.Split(trimmed, "\n") {
		l := strings.TrimSpace(line)
		if l == "" {
			continue
		}
		// Only parse Error: / adapt: / validate: lines or fallback to last non-empty line
		if !strings.Contains(l, "Error:") && !strings.Contains(l, "adapt:") && !strings.Contains(l, "validate:") &&
			!reAtFileLine.MatchString(l) && !reColonFileLine.MatchString(l) {
			continue
		}

		msg := l
		if cleanDir != "" {
			msg = strings.ReplaceAll(msg, cleanDir+string(filepath.Separator), "")
		}

		if m := reAtFileLine.FindStringSubmatch(l); len(m) == 3 {
			ln, _ := strconv.Atoi(m[2])
			diags = append(diags, Diagnostic{
				File:    relativize(m[1]),
				Line:    ln,
				Message: strings.TrimPrefix(msg, "Error: "),
				Raw:     l,
			})
			continue
		}
		if m := reColonFileLine.FindStringSubmatch(l); len(m) >= 3 {
			ln, _ := strconv.Atoi(m[2])
			diags = append(diags, Diagnostic{
				File:    relativize(m[1]),
				Line:    ln,
				Message: strings.TrimPrefix(msg, "Error: "),
				Raw:     l,
			})
			continue
		}

		diags = append(diags, Diagnostic{
			Message: strings.TrimPrefix(msg, "Error: "),
			Raw:     l,
		})
	}

	if len(diags) == 0 {
		msg := trimmed
		if cleanDir != "" {
			msg = strings.ReplaceAll(msg, cleanDir+string(filepath.Separator), "")
		}
		diags = append(diags, Diagnostic{
			Message: msg,
			Raw:     trimmed,
		})
	}

	return diags
}
