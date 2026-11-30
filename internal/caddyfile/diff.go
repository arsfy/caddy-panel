package caddyfile

import (
	"fmt"
	"strings"
)

type DiffLine struct {
	Type    string `json:"type"` // "context", "add", "del"
	OldLine int    `json:"oldLine,omitempty"`
	NewLine int    `json:"newLine,omitempty"`
	Content string `json:"content"`
}

type DiffHunk struct {
	OldStart int        `json:"oldStart"`
	OldCount int        `json:"oldCount"`
	NewStart int        `json:"newStart"`
	NewCount int        `json:"newCount"`
	Lines    []DiffLine `json:"lines"`
}

type FileDiff struct {
	Path      string     `json:"path"`
	Status    string     `json:"status"` // "modified", "added", "deleted", "unchanged"
	Additions int        `json:"additions"`
	Deletions int        `json:"deletions"`
	Unified   string     `json:"unified"`
	Hunks     []DiffHunk `json:"hunks"`
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	lines := strings.Split(s, "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

// ComputeFileDiff computes a structured and unified diff for a single file.
func ComputeFileDiff(path, oldText, newText string, contextLines int) FileDiff {
	if contextLines <= 0 {
		contextLines = 3
	}
	if oldText == newText {
		return FileDiff{
			Path:   path,
			Status: "unchanged",
		}
	}
	status := "modified"
	if oldText == "" {
		status = "added"
	} else if newText == "" {
		status = "deleted"
	}

	a := splitLines(oldText)
	b := splitLines(newText)

	edits := lcsDiff(a, b)
	var additions, deletions int
	for _, e := range edits {
		switch e.Type {
		case "add":
			additions++
		case "del":
			deletions++
		}
	}

	hunks := groupHunks(edits, contextLines)
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("--- a/%s\n+++ b/%s\n", path, path))
	for _, h := range hunks {
		sb.WriteString(fmt.Sprintf("@@ -%d,%d +%d,%d @@\n", h.OldStart, h.OldCount, h.NewStart, h.NewCount))
		for _, l := range h.Lines {
			prefix := " "
			if l.Type == "add" {
				prefix = "+"
			} else if l.Type == "del" {
				prefix = "-"
			}
			sb.WriteString(prefix)
			sb.WriteString(l.Content)
			sb.WriteByte('\n')
		}
	}

	return FileDiff{
		Path:      path,
		Status:    status,
		Additions: additions,
		Deletions: deletions,
		Unified:   sb.String(),
		Hunks:     hunks,
	}
}

func lcsDiff(a, b []string) []DiffLine {
	m, n := len(a), len(b)
	// Trim common prefix and suffix for speed on large files
	prefix := 0
	for prefix < m && prefix < n && a[prefix] == b[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < (m-prefix) && suffix < (n-prefix) && a[m-1-suffix] == b[n-1-suffix] {
		suffix++
	}

	var out []DiffLine
	for i := 0; i < prefix; i++ {
		out = append(out, DiffLine{
			Type:    "context",
			OldLine: i + 1,
			NewLine: i + 1,
			Content: a[i],
		})
	}

	am := a[prefix : m-suffix]
	bm := b[prefix : n-suffix]
	mm, nn := len(am), len(bm)

	dp := make([][]int, mm+1)
	for i := range dp {
		dp[i] = make([]int, nn+1)
	}
	for i := mm - 1; i >= 0; i-- {
		for j := nn - 1; j >= 0; j-- {
			if am[i] == bm[j] {
				dp[i][j] = dp[i+1][j+1] + 1
			} else if dp[i+1][j] >= dp[i][j+1] {
				dp[i][j] = dp[i+1][j]
			} else {
				dp[i][j] = dp[i][j+1]
			}
		}
	}

	i, j := 0, 0
	for i < mm && j < nn {
		if am[i] == bm[j] {
			out = append(out, DiffLine{
				Type:    "context",
				OldLine: prefix + i + 1,
				NewLine: prefix + j + 1,
				Content: am[i],
			})
			i++
			j++
		} else if dp[i+1][j] >= dp[i][j+1] {
			out = append(out, DiffLine{
				Type:    "del",
				OldLine: prefix + i + 1,
				Content: am[i],
			})
			i++
		} else {
			out = append(out, DiffLine{
				Type:    "add",
				NewLine: prefix + j + 1,
				Content: bm[j],
			})
			j++
		}
	}
	for i < mm {
		out = append(out, DiffLine{
			Type:    "del",
			OldLine: prefix + i + 1,
			Content: am[i],
		})
		i++
	}
	for j < nn {
		out = append(out, DiffLine{
			Type:    "add",
			NewLine: prefix + j + 1,
			Content: bm[j],
		})
		j++
	}

	for k := 0; k < suffix; k++ {
		oi := m - suffix + k
		ni := n - suffix + k
		out = append(out, DiffLine{
			Type:    "context",
			OldLine: oi + 1,
			NewLine: ni + 1,
			Content: a[oi],
		})
	}
	return out
}

func groupHunks(edits []DiffLine, ctx int) []DiffHunk {
	if len(edits) == 0 {
		return nil
	}
	var changeIdxs []int
	for i, e := range edits {
		if e.Type != "context" {
			changeIdxs = append(changeIdxs, i)
		}
	}
	if len(changeIdxs) == 0 {
		return nil
	}

	type span struct{ start, end int }
	var spans []span
	for _, ci := range changeIdxs {
		s := ci - ctx
		if s < 0 {
			s = 0
		}
		e := ci + ctx + 1
		if e > len(edits) {
			e = len(edits)
		}
		if len(spans) > 0 && s <= spans[len(spans)-1].end {
			if e > spans[len(spans)-1].end {
				spans[len(spans)-1].end = e
			}
		} else {
			spans = append(spans, span{s, e})
		}
	}

	var hunks []DiffHunk
	for _, sp := range spans {
		slice := edits[sp.start:sp.end]
		var oldStart, newStart, oldCount, newCount int
		for _, l := range slice {
			if l.OldLine > 0 && oldStart == 0 {
				oldStart = l.OldLine
			}
			if l.NewLine > 0 && newStart == 0 {
				newStart = l.NewLine
			}
			switch l.Type {
			case "context":
				oldCount++
				newCount++
			case "del":
				oldCount++
			case "add":
				newCount++
			}
		}
		if oldStart == 0 && oldCount == 0 {
			oldStart = 0
		} else if oldStart == 0 {
			oldStart = 1
		}
		if newStart == 0 && newCount == 0 {
			newStart = 0
		} else if newStart == 0 {
			newStart = 1
		}
		hunks = append(hunks, DiffHunk{
			OldStart: oldStart,
			OldCount: oldCount,
			NewStart: newStart,
			NewCount: newCount,
			Lines:    slice,
		})
	}
	return hunks
}
