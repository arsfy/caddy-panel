package caddyfile

import (
	"encoding/json"
	"fmt"
	"sort"
)

type LogRollChange struct {
	Filename   string `json:"filename"`
	OldSummary string `json:"oldSummary"`
	NewSummary string `json:"newSummary"`
}

type caddyAdaptedLogRoot struct {
	Logging *struct {
		Logs map[string]struct {
			Writer json.RawMessage `json:"writer"`
		} `json:"logs"`
	} `json:"logging"`
}

type caddyFileWriter struct {
	Output        string   `json:"output"`
	Filename      string   `json:"filename"`
	Roll          *bool    `json:"roll"`
	RollDisabled  *bool    `json:"roll_disabled"`
	RollSizeMB    *float64 `json:"roll_size_mb"`
	RollGzip      *bool    `json:"roll_gzip"`
	RollLocalTime *bool    `json:"roll_local_time"`
	RollKeep      *int     `json:"roll_keep"`
	RollKeepDays  *float64 `json:"roll_keep_days"`
}

func normalizeRollSummary(w caddyFileWriter) string {
	roll := true
	if w.Roll != nil && !*w.Roll {
		roll = false
	}
	if w.RollDisabled != nil && *w.RollDisabled {
		roll = false
	}
	if !roll {
		return "roll=disabled"
	}
	sizeMB := 100.0
	if w.RollSizeMB != nil {
		sizeMB = *w.RollSizeMB
	}
	keep := 10
	if w.RollKeep != nil {
		keep = *w.RollKeep
	}
	keepDays := 90.0
	if w.RollKeepDays != nil {
		keepDays = *w.RollKeepDays
	}
	gzip := true
	if w.RollGzip != nil {
		gzip = *w.RollGzip
	}
	localTime := false
	if w.RollLocalTime != nil {
		localTime = *w.RollLocalTime
	}
	return fmt.Sprintf("size=%.4gMiB keep=%d keep_days=%.4g gzip=%v local_time=%v",
		sizeMB, keep, keepDays, gzip, localTime)
}

func extractFileRollMap(adaptedJSON string) map[string]string {
	out := make(map[string]string)
	if adaptedJSON == "" {
		return out
	}
	var root caddyAdaptedLogRoot
	if err := json.Unmarshal([]byte(adaptedJSON), &root); err != nil || root.Logging == nil {
		return out
	}
	for _, lg := range root.Logging.Logs {
		if len(lg.Writer) == 0 {
			continue
		}
		var w caddyFileWriter
		if err := json.Unmarshal(lg.Writer, &w); err != nil {
			continue
		}
		if w.Output == "file" && w.Filename != "" {
			out[w.Filename] = normalizeRollSummary(w)
		}
	}
	return out
}

// DetectLogRollChanges compares the active adapted Caddy JSON with candidate adapted JSON
// and returns any open file paths whose log rolling parameters were modified (requiring subprocess restart).
func DetectLogRollChanges(oldAdaptedJSON, newAdaptedJSON string) []LogRollChange {
	oldMap := extractFileRollMap(oldAdaptedJSON)
	newMap := extractFileRollMap(newAdaptedJSON)
	if len(oldMap) == 0 || len(newMap) == 0 {
		return nil
	}

	var changes []LogRollChange
	for fn, newSum := range newMap {
		if oldSum, exists := oldMap[fn]; exists && oldSum != newSum {
			changes = append(changes, LogRollChange{
				Filename:   fn,
				OldSummary: oldSum,
				NewSummary: newSum,
			})
		}
	}
	sort.Slice(changes, func(i, j int) bool {
		return changes[i].Filename < changes[j].Filename
	})
	return changes
}
