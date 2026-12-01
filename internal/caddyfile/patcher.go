package caddyfile

import (
	"fmt"
	"reflect"
	"sort"
	"strings"
)

type byteEdit struct {
	Start int
	End   int
	Text  string
}

func applyEdits(src string, edits []byteEdit) (string, error) {
	if len(edits) == 0 {
		return src, nil
	}
	// Sort descending by Start (and End descending for ties)
	sorted := make([]byteEdit, len(edits))
	copy(sorted, edits)
	sort.SliceStable(sorted, func(i, j int) bool {
		if sorted[i].Start != sorted[j].Start {
			return sorted[i].Start > sorted[j].Start
		}
		return sorted[i].End > sorted[j].End
	})

	// Check for illegal overlapping edits
	for i := 0; i < len(sorted)-1; i++ {
		newer := sorted[i]
		older := sorted[i+1]
		if older.End > newer.Start {
			return "", fmt.Errorf("overlapping byte edits [%d,%d) and [%d,%d)", older.Start, older.End, newer.Start, newer.End)
		}
	}

	out := src
	for _, e := range sorted {
		if e.Start < 0 || e.End > len(out) || e.Start > e.End {
			return "", fmt.Errorf("invalid byte edit range [%d,%d) on len %d", e.Start, e.End, len(out))
		}
		out = out[:e.Start] + e.Text + out[e.End:]
	}
	return out, nil
}

// ApplySiteUpdate surgically patches originalSrc according to updated SiteFileView.
// If no fields changed, originalSrc is returned 100% byte-for-byte identical.
func ApplySiteUpdate(originalSrc string, updated SiteFileView) (string, error) {
	doc, err := Parse(originalSrc)
	if err != nil {
		return "", err
	}
	origView := ExtractSiteFileView(doc)

	updCopy := updated
	targetDisabled := updCopy.Disabled
	normalizeSiteFileView(&updCopy)

	// Fast path: zero changes at all -> return originalSrc byte-for-byte!
	if origView.Disabled == targetDisabled && reflect.DeepEqual(origView.Blocks, updCopy.Blocks) {
		return originalSrc, nil
	}

	// Perform structural edits on the active (uncommented) representation
	activeSrc := doc.EffectiveSource
	if !reflect.DeepEqual(origView.Blocks, updCopy.Blocks) {
		activeDoc, err := parseActive(activeSrc)
		if err != nil {
			return "", err
		}
		activeSrc, err = patchSiteBlocks(activeSrc, activeDoc, origView.Blocks, updCopy.Blocks)
		if err != nil {
			return "", err
		}
	}

	if targetDisabled {
		return CommentSite(activeSrc), nil
	}
	return activeSrc, nil
}

func patchSiteBlocks(src string, doc *Document, origBlocks, updBlocks []SiteBlockView) (string, error) {
	origItems := make(map[string]*TopItem)
	var orderedOrig []*TopItem
	for _, it := range doc.Items {
		if it.Kind == TopSite {
			origItems[it.ID] = it
			orderedOrig = append(orderedOrig, it)
		}
	}
	origViewByID := make(map[string]SiteBlockView)
	for _, b := range origBlocks {
		origViewByID[b.ID] = b
	}

	// Check if existing blocks maintained relative order
	sameOrder := true
	lastIdx := -1
	origPos := make(map[string]int)
	for idx, b := range origBlocks {
		origPos[b.ID] = idx
	}
	for _, b := range updBlocks {
		if p, ok := origPos[b.ID]; ok {
			if p <= lastIdx {
				sameOrder = false
				break
			}
			lastIdx = p
		}
	}

	if !sameOrder || len(orderedOrig) == 0 {
		// Render/splice blocks cleanly while reusing raw text of unmodified blocks
		var parts []string
		for _, ub := range updBlocks {
			if ob, ok := origViewByID[ub.ID]; ok {
				it := origItems[ub.ID]
				if reflect.DeepEqual(ob, ub) {
					parts = append(parts, strings.TrimRight(src[it.Span[0]:it.Span[1]], "\r\n"))
				} else {
					subEdits, err := diffSingleSiteBlock(src, it, ob, ub)
					if err != nil {
						return "", err
					}
					// Shift edits relative to it.Span[0]
					blockRaw := src[it.Span[0]:it.Span[1]]
					var rel []byteEdit
					for _, e := range subEdits {
						rel = append(rel, byteEdit{Start: e.Start - it.Span[0], End: e.End - it.Span[0], Text: e.Text})
					}
					patched, err := applyEdits(blockRaw, rel)
					if err != nil {
						return "", err
					}
					parts = append(parts, strings.TrimRight(patched, "\r\n"))
				}
			} else {
				parts = append(parts, renderSiteBlock(ub))
			}
		}
		if len(orderedOrig) == 0 {
			joined := strings.Join(parts, "\n\n")
			if joined != "" && !strings.HasSuffix(joined, "\n") {
				joined += "\n"
			}
			return joined, nil
		}
		startOff := orderedOrig[0].LineSpan[0]
		endOff := orderedOrig[len(orderedOrig)-1].LineSpan[1]
		replacement := strings.Join(parts, "\n\n")
		if len(parts) > 0 {
			replacement += "\n"
		}
		return applyEdits(src, []byteEdit{{Start: startOff, End: endOff, Text: replacement}})
	}

	var edits []byteEdit
	keptIDs := make(map[string]bool)
	for _, ub := range updBlocks {
		if ub.ID != "" {
			if _, ok := origItems[ub.ID]; ok {
				keptIDs[ub.ID] = true
			}
		}
	}

	// Deletions of removed site blocks
	for _, ob := range origBlocks {
		if !keptIDs[ob.ID] {
			it := origItems[ob.ID]
			delStart := it.LineSpan[0]
			delEnd := it.LineSpan[1]
			// Also trim one extra preceding blank line if deleting non-first block
			if delStart > 0 && src[delStart-1] == '\n' && delStart >= 2 && src[delStart-2] == '\n' {
				delStart--
			}
			edits = append(edits, byteEdit{Start: delStart, End: delEnd, Text: ""})
		}
	}

	// In-place updates + insertions of new site blocks
	var pendingBeforeFirst []string
	var lastAnchorEnd int = -1
	var pendingAfterAnchor []string
	flushAfterAnchor := func() {
		if lastAnchorEnd >= 0 && len(pendingAfterAnchor) > 0 {
			var sb strings.Builder
			if lastAnchorEnd > 0 && src[lastAnchorEnd-1] != '\n' {
				sb.WriteByte('\n')
			}
			for _, p := range pendingAfterAnchor {
				sb.WriteByte('\n')
				sb.WriteString(p)
				sb.WriteByte('\n')
			}
			edits = append(edits, byteEdit{Start: lastAnchorEnd, End: lastAnchorEnd, Text: sb.String()})
			pendingAfterAnchor = nil
		}
	}

	for _, ub := range updBlocks {
		if it, ok := origItems[ub.ID]; ok {
			flushAfterAnchor()
			if len(pendingBeforeFirst) > 0 {
				var sb strings.Builder
				for _, p := range pendingBeforeFirst {
					sb.WriteString(p)
					sb.WriteString("\n\n")
				}
				edits = append(edits, byteEdit{Start: it.LineSpan[0], End: it.LineSpan[0], Text: sb.String()})
				pendingBeforeFirst = nil
			}
			ob := origViewByID[ub.ID]
			if !reflect.DeepEqual(ob, ub) {
				sub, err := diffSingleSiteBlock(src, it, ob, ub)
				if err != nil {
					return "", err
				}
				edits = append(edits, sub...)
			}
			lastAnchorEnd = it.LineSpan[1]
		} else {
			rendered := renderSiteBlock(ub)
			if lastAnchorEnd < 0 {
				pendingBeforeFirst = append(pendingBeforeFirst, rendered)
			} else {
				pendingAfterAnchor = append(pendingAfterAnchor, rendered)
			}
		}
	}
	flushAfterAnchor()
	if len(pendingBeforeFirst) > 0 {
		// All existing blocks were deleted, insert at end/top
		anchor := len(src)
		if len(orderedOrig) > 0 {
			anchor = orderedOrig[0].LineSpan[0]
		}
		text := strings.Join(pendingBeforeFirst, "\n\n") + "\n"
		edits = append(edits, byteEdit{Start: anchor, End: anchor, Text: text})
	}

	return applyEdits(src, edits)
}

func diffSingleSiteBlock(src string, item *TopItem, orig, upd SiteBlockView) ([]byteEdit, error) {
	var edits []byteEdit

	// 1. Site addresses
	if !reflect.DeepEqual(orig.Addresses, upd.Addresses) {
		origHeader := src[item.HeaderSpan[0]:item.HeaderSpan[1]]
		newHeader := formatSiteAddresses(upd.Addresses, strings.Contains(origHeader, "\n"))
		edits = append(edits, byteEdit{
			Start: item.HeaderSpan[0],
			End:   item.HeaderSpan[1],
			Text:  newHeader,
		})
	}

	dirByID := make(map[string]*Directive)
	for _, d := range item.Directives {
		indexDirectives(d, dirByID)
	}

	// Determine insertion point at top of block body (right after '{' and its newline)
	topInsertOffset := blockTopInsertOffset(src, item.OpenBrace.End)
	var topInserts []string

	// 2. CommonLog ('import common <name>')
	if !reflect.DeepEqual(orig.CommonLog, upd.CommonLog) {
		if orig.CommonLog.Enabled && !upd.CommonLog.Enabled {
			if d := dirByID[orig.CommonLog.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if orig.CommonLog.Enabled && upd.CommonLog.Enabled {
			if d := dirByID[orig.CommonLog.ID]; d != nil && len(d.Args) == 2 {
				edits = append(edits, byteEdit{
					Start: d.Args[1].Start,
					End:   d.Args[1].End,
					Text:  FormatArg(upd.CommonLog.LogName, d.Args[1].Quote),
				})
			}
		} else if !orig.CommonLog.Enabled && upd.CommonLog.Enabled {
			topInserts = append(topInserts, fmt.Sprintf("\timport common %s\n", FormatArg(upd.CommonLog.LogName, "")))
		}
	}

	// 3. TLS
	if !reflect.DeepEqual(orig.TLS, upd.TLS) {
		origActive := orig.TLS.Mode != "" && orig.TLS.Mode != "auto" && orig.TLS.ID != ""
		updActive := upd.TLS.Mode != "" && upd.TLS.Mode != "auto"
		if origActive && !updActive {
			if d := dirByID[orig.TLS.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if origActive && updActive {
			if d := dirByID[orig.TLS.ID]; d != nil {
				edits = append(edits, byteEdit{
					Start: d.Span[0],
					End:   d.Span[1],
					Text:  renderTLSDirective(upd.TLS, d.Indent),
				})
			}
		} else if !origActive && updActive {
			topInserts = append(topInserts, "\t"+renderTLSDirective(upd.TLS, "\t")+"\n")
		}
	}

	// 4. Encode
	if !reflect.DeepEqual(orig.Encode, upd.Encode) {
		if orig.Encode.Enabled && !upd.Encode.Enabled {
			if d := dirByID[orig.Encode.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if orig.Encode.Enabled && upd.Encode.Enabled {
			if d := dirByID[orig.Encode.ID]; d != nil {
				edits = append(edits, byteEdit{
					Start: d.Span[0],
					End:   d.Span[1],
					Text:  "encode " + formatArgsList(upd.Encode.Algorithms),
				})
			}
		} else if !orig.Encode.Enabled && upd.Encode.Enabled && len(upd.Encode.Algorithms) > 0 {
			topInserts = append(topInserts, "\tencode "+formatArgsList(upd.Encode.Algorithms)+"\n")
		}
	}

	// 5. Root
	if !reflect.DeepEqual(orig.Root, upd.Root) {
		if orig.Root.Enabled && !upd.Root.Enabled {
			if d := dirByID[orig.Root.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if orig.Root.Enabled && upd.Root.Enabled {
			if d := dirByID[orig.Root.ID]; d != nil {
				matcher := upd.Root.Matcher
				if matcher == "" {
					matcher = "*"
				}
				if len(d.Args) == 2 && orig.Root.Matcher == matcher {
					// Surgical path-only replacement
					edits = append(edits, byteEdit{
						Start: d.Args[1].Start,
						End:   d.Args[1].End,
						Text:  FormatArg(upd.Root.Path, d.Args[1].Quote),
					})
				} else {
					edits = append(edits, byteEdit{
						Start: d.Span[0],
						End:   d.Span[1],
						Text:  fmt.Sprintf("root %s %s", FormatArg(matcher, ""), FormatArg(upd.Root.Path, "")),
					})
				}
			}
		} else if !orig.Root.Enabled && upd.Root.Enabled {
			matcher := upd.Root.Matcher
			if matcher == "" {
				matcher = "*"
			}
			topInserts = append(topInserts, fmt.Sprintf("\troot %s %s\n", FormatArg(matcher, ""), FormatArg(upd.Root.Path, "")))
		}
	}

	// 6. RequestBody
	if !reflect.DeepEqual(orig.RequestBody, upd.RequestBody) {
		if orig.RequestBody.Enabled && !upd.RequestBody.Enabled {
			if d := dirByID[orig.RequestBody.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if orig.RequestBody.Enabled && upd.RequestBody.Enabled {
			if d := dirByID[orig.RequestBody.ID]; d != nil && len(d.Children) == 1 && len(d.Children[0].Args) == 1 {
				arg := d.Children[0].Args[0]
				edits = append(edits, byteEdit{
					Start: arg.Start,
					End:   arg.End,
					Text:  FormatArg(upd.RequestBody.MaxSize, arg.Quote),
				})
			}
		} else if !orig.RequestBody.Enabled && upd.RequestBody.Enabled {
			topInserts = append(topInserts, fmt.Sprintf("\trequest_body {\n\t\tmax_size %s\n\t}\n", FormatArg(upd.RequestBody.MaxSize, "")))
		}
	}

	// 7. CustomLog
	if !reflect.DeepEqual(orig.CustomLog, upd.CustomLog) {
		if orig.CustomLog.Enabled && !upd.CustomLog.Enabled {
			if d := dirByID[orig.CustomLog.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		} else if orig.CustomLog.Enabled && upd.CustomLog.Enabled {
			if d := dirByID[orig.CustomLog.ID]; d != nil {
				edits = append(edits, byteEdit{
					Start: d.Span[0],
					End:   d.Span[1],
					Text:  renderCustomLog(upd.CustomLog, d.Indent),
				})
			}
		} else if !orig.CustomLog.Enabled && upd.CustomLog.Enabled {
			topInserts = append(topInserts, "\t"+renderCustomLog(upd.CustomLog, "\t")+"\n")
		}
	}

	if len(topInserts) > 0 {
		edits = append(edits, byteEdit{
			Start: topInsertOffset,
			End:   topInsertOffset,
			Text:  strings.Join(topInserts, ""),
		})
	}

	// 8. Route entries (preserving untouched directives, comments, and ordering)
	if !reflect.DeepEqual(orig.Entries, upd.Entries) {
		entryEdits, err := diffRouteEntries(src, item.OpenBrace, item.CloseBrace, "\t", dirByID, orig.Entries, upd.Entries)
		if err != nil {
			return nil, err
		}
		edits = append(edits, entryEdits...)
	}

	return edits, nil
}

func indexDirectives(d *Directive, m map[string]*Directive) {
	m[d.ID] = d
	for _, ch := range d.Children {
		indexDirectives(ch, m)
	}
}

func blockTopInsertOffset(src string, openBraceEnd int) int {
	i := openBraceEnd
	for i < len(src) && (src[i] == ' ' || src[i] == '\t') {
		i++
	}
	if i < len(src) && src[i] == '#' {
		for i < len(src) && src[i] != '\n' {
			i++
		}
	}
	if i < len(src) && src[i] == '\r' {
		i++
	}
	if i < len(src) && src[i] == '\n' {
		i++
	}
	return i
}

func blockBottomInsertOffset(src string, closeBraceStart int) int {
	i := closeBraceStart
	for i > 0 && (src[i-1] == ' ' || src[i-1] == '\t') {
		i--
	}
	return i
}

func diffRouteEntries(
	src string,
	openBrace, closeBrace Token,
	childIndent string,
	dirByID map[string]*Directive,
	origEntries, updEntries []RouteEntryView,
) ([]byteEdit, error) {
	origByID := make(map[string]RouteEntryView)
	origOrder := make(map[string]int)
	for idx, e := range origEntries {
		if e.ID != "" {
			origByID[e.ID] = e
			origOrder[e.ID] = idx
		}
	}

	sameOrder := true
	lastPos := -1
	for _, ue := range updEntries {
		if ue.ID != "" {
			if p, ok := origOrder[ue.ID]; ok {
				if p <= lastPos {
					sameOrder = false
					break
				}
				lastPos = p
			}
		}
	}

	if !sameOrder && len(origEntries) > 0 {
		// Reordered: rebuild range from first orig directive to last orig directive, keeping unmodified raw slices!
		firstDir := dirByID[origEntries[0].ID]
		lastDir := dirByID[origEntries[len(origEntries)-1].ID]
		var sb strings.Builder
		for _, ue := range updEntries {
			if oe, ok := origByID[ue.ID]; ok {
				d := dirByID[ue.ID]
				if reflect.DeepEqual(oe, ue) {
					rawSlice := src[d.LineSpan[0]:d.LineSpan[1]]
					sb.WriteString(rawSlice)
					if !strings.HasSuffix(rawSlice, "\n") {
						sb.WriteByte('\n')
					}
				} else {
					subEdits, err := diffSingleRouteEntry(src, d, dirByID, oe, ue)
					if err != nil {
						return nil, err
					}
					rawSlice := src[d.LineSpan[0]:d.LineSpan[1]]
					var rel []byteEdit
					for _, e := range subEdits {
						rel = append(rel, byteEdit{Start: e.Start - d.LineSpan[0], End: e.End - d.LineSpan[0], Text: e.Text})
					}
					patched, err := applyEdits(rawSlice, rel)
					if err != nil {
						return nil, err
					}
					sb.WriteString(patched)
					if !strings.HasSuffix(patched, "\n") {
						sb.WriteByte('\n')
					}
				}
			} else {
				sb.WriteString(childIndent)
				sb.WriteString(renderRouteEntry(ue, childIndent))
				sb.WriteByte('\n')
			}
		}
		return []byteEdit{{
			Start: firstDir.LineSpan[0],
			End:   lastDir.LineSpan[1],
			Text:  sb.String(),
		}}, nil
	}

	var edits []byteEdit
	kept := make(map[string]bool)
	for _, ue := range updEntries {
		if ue.ID != "" {
			if _, ok := origByID[ue.ID]; ok {
				kept[ue.ID] = true
			}
		}
	}

	// Deletions
	for _, oe := range origEntries {
		if !kept[oe.ID] {
			if d := dirByID[oe.ID]; d != nil {
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
			}
		}
	}

	var pendingBefore []string
	lastAnchor := -1
	var pendingAfter []string

	flushAfter := func() {
		if lastAnchor >= 0 && len(pendingAfter) > 0 {
			var sb strings.Builder
			if lastAnchor > 0 && src[lastAnchor-1] != '\n' {
				sb.WriteByte('\n')
			}
			for _, line := range pendingAfter {
				sb.WriteString(childIndent)
				sb.WriteString(line)
				sb.WriteByte('\n')
			}
			edits = append(edits, byteEdit{Start: lastAnchor, End: lastAnchor, Text: sb.String()})
			pendingAfter = nil
		}
	}

	for _, ue := range updEntries {
		if oe, ok := origByID[ue.ID]; ok {
			d := dirByID[ue.ID]
			flushAfter()
			if len(pendingBefore) > 0 {
				var sb strings.Builder
				for _, line := range pendingBefore {
					sb.WriteString(childIndent)
					sb.WriteString(line)
					sb.WriteByte('\n')
				}
				edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[0], Text: sb.String()})
				pendingBefore = nil
			}
			if !reflect.DeepEqual(oe, ue) {
				sub, err := diffSingleRouteEntry(src, d, dirByID, oe, ue)
				if err != nil {
					return nil, err
				}
				edits = append(edits, sub...)
			}
			lastAnchor = d.LineSpan[1]
		} else {
			rendered := renderRouteEntry(ue, childIndent)
			if lastAnchor < 0 {
				pendingBefore = append(pendingBefore, rendered)
			} else {
				pendingAfter = append(pendingAfter, rendered)
			}
		}
	}
	flushAfter()

	if len(pendingBefore) > 0 {
		insertAt := blockBottomInsertOffset(src, closeBrace.Start)
		var sb strings.Builder
		if insertAt > openBrace.End && src[insertAt-1] != '\n' {
			sb.WriteByte('\n')
		}
		for _, line := range pendingBefore {
			sb.WriteString(childIndent)
			sb.WriteString(line)
			sb.WriteByte('\n')
		}
		edits = append(edits, byteEdit{Start: insertAt, End: insertAt, Text: sb.String()})
	}

	return edits, nil
}

func diffSingleRouteEntry(
	src string,
	d *Directive,
	dirByID map[string]*Directive,
	orig, upd RouteEntryView,
) ([]byteEdit, error) {
	indent := d.Indent
	if indent == "" {
		indent = "\t"
	}

	// Surgical path for handle / handle_path
	if (orig.Kind == "handle" || orig.Kind == "handle_path") &&
		(upd.Kind == "handle" || upd.Kind == "handle_path") && d.HasBlock {
		var edits []byteEdit
		if orig.Kind != upd.Kind {
			edits = append(edits, byteEdit{
				Start: d.NameToken.Start,
				End:   d.NameToken.End,
				Text:  upd.Kind,
			})
		}
		if orig.Matcher != upd.Matcher {
			if len(d.Args) == 1 && upd.Matcher != "" {
				edits = append(edits, byteEdit{
					Start: d.Args[0].Start,
					End:   d.Args[0].End,
					Text:  FormatArg(upd.Matcher, d.Args[0].Quote),
				})
			} else if len(d.Args) == 1 && upd.Matcher == "" {
				edits = append(edits, byteEdit{
					Start: d.NameToken.End,
					End:   d.Args[0].End,
					Text:  "",
				})
			} else if len(d.Args) == 0 && upd.Matcher != "" {
				edits = append(edits, byteEdit{
					Start: d.NameToken.End,
					End:   d.NameToken.End,
					Text:  " " + FormatArg(upd.Matcher, ""),
				})
			}
		}
		if !reflect.DeepEqual(orig.Children, upd.Children) {
			sub, err := diffRouteEntries(src, d.OpenBrace, d.CloseBrace, indent+"\t", dirByID, orig.Children, upd.Children)
			if err != nil {
				return nil, err
			}
			edits = append(edits, sub...)
		}
		return edits, nil
	}

	// Surgical path for reverse_proxy
	if orig.Kind == "reverse_proxy" && upd.Kind == "reverse_proxy" && orig.Proxy != nil && upd.Proxy != nil {
		return diffReverseProxyInPlace(src, d, orig, upd)
	}

	// Surgical path for block header
	if orig.Kind == "header" && upd.Kind == "header" && orig.Header != nil && upd.Header != nil &&
		orig.Header.IsBlock && upd.Header.IsBlock && d.HasBlock {
		return diffHeaderBlockInPlace(src, d, orig, upd)
	}

	// Surgical path for import snippet (e.g. 'import common example.com')
	if orig.Kind == "import" && upd.Kind == "import" && orig.ImportName == upd.ImportName &&
		len(orig.ImportArgs) == 1 && len(upd.ImportArgs) == 1 && len(d.Args) == 2 {
		return []byteEdit{{
			Start: d.Args[1].Start,
			End:   d.Args[1].End,
			Text:  FormatArg(upd.ImportArgs[0], d.Args[1].Quote),
		}}, nil
	}

	// Fallback: replace only this single directive's Span [Start, End)
	return []byteEdit{{
		Start: d.Span[0],
		End:   d.Span[1],
		Text:  renderRouteEntry(upd, indent),
	}}, nil
}

// diffScalarChild patches a single-argument child directive (e.g. flush_interval)
// inside an existing block: removes it, rewrites its argument, or queues an insert.
func diffScalarChild(name string, dir *Directive, oldVal, newVal string, bottomInserts *[]string) []byteEdit {
	if oldVal == newVal {
		return nil
	}
	switch {
	case dir != nil && newVal == "":
		return []byteEdit{{Start: dir.LineSpan[0], End: dir.LineSpan[1], Text: ""}}
	case dir != nil && len(dir.Args) == 1:
		return []byteEdit{{Start: dir.Args[0].Start, End: dir.Args[0].End, Text: FormatArg(newVal, dir.Args[0].Quote)}}
	case dir == nil && newVal != "":
		*bottomInserts = append(*bottomInserts, name+" "+FormatArg(newVal, ""))
	}
	return nil
}

func diffReverseProxyInPlace(src string, d *Directive, orig, upd RouteEntryView) ([]byteEdit, error) {
	indent := d.Indent
	if indent == "" {
		indent = "\t"
	}
	op := orig.Proxy
	up := upd.Proxy

	// If originally had no '{ ... }' block and now needs one (or vice versa), replace d.Span cleanly
	needsBlock := len(up.Imports) > 0 || len(up.HeadersUp) > 0 || len(up.HeadersDown) > 0 ||
		up.FlushInterval != "" || up.StreamCloseDelay != "" || up.Transport != nil || len(up.ExtraRaw) > 0
	if !d.HasBlock || !needsBlock {
		return []byteEdit{{
			Start: d.Span[0],
			End:   d.Span[1],
			Text:  renderRouteEntry(upd, indent),
		}}, nil
	}

	var edits []byteEdit

	// 1. Header args (matcher + upstreams)
	if orig.Matcher != upd.Matcher || !reflect.DeepEqual(op.Upstreams, up.Upstreams) {
		var argParts []string
		if upd.Matcher != "" {
			argParts = append(argParts, FormatArg(upd.Matcher, ""))
		}
		for _, u := range up.Upstreams {
			argParts = append(argParts, FormatArg(u, ""))
		}
		edits = append(edits, byteEdit{
			Start: d.Args[0].Start,
			End:   d.Args[len(d.Args)-1].End,
			Text:  strings.Join(argParts, " "),
		})
	}

	childIndent := indent + "\t"
	var bottomInserts []string

	// Index existing child directives
	childByID := make(map[string]*Directive)
	var flushDir, streamCloseDir, transportDir *Directive
	for _, ch := range d.Children {
		childByID[ch.ID] = ch
		if ch.Name == "flush_interval" && flushDir == nil {
			flushDir = ch
		}
		if ch.Name == "stream_close_delay" && streamCloseDir == nil {
			streamCloseDir = ch
		}
		if ch.Name == "transport" && len(ch.Args) == 1 && ch.Args[0].Value == "http" && transportDir == nil {
			transportDir = ch
		}
	}

	// 2. Imports inside reverse_proxy
	if !reflect.DeepEqual(op.Imports, up.Imports) {
		keptImp := make(map[string]bool)
		for _, ui := range up.Imports {
			if ch := childByID[ui.ID]; ch != nil {
				keptImp[ui.ID] = true
				edits = append(edits, byteEdit{
					Start: ch.Span[0],
					End:   ch.Span[1],
					Text:  renderSnippetCall(ui),
				})
			} else {
				bottomInserts = append(bottomInserts, renderSnippetCall(ui))
			}
		}
		for _, oi := range op.Imports {
			if !keptImp[oi.ID] {
				if ch := childByID[oi.ID]; ch != nil {
					edits = append(edits, byteEdit{Start: ch.LineSpan[0], End: ch.LineSpan[1], Text: ""})
				}
			}
		}
	}

	// 3. HeadersUp
	if !reflect.DeepEqual(op.HeadersUp, up.HeadersUp) {
		edits = append(edits, diffProxyHeaderOps("header_up", childByID, op.HeadersUp, up.HeadersUp, &bottomInserts)...)
	}

	// 4. HeadersDown
	if !reflect.DeepEqual(op.HeadersDown, up.HeadersDown) {
		edits = append(edits, diffProxyHeaderOps("header_down", childByID, op.HeadersDown, up.HeadersDown, &bottomInserts)...)
	}

	// 5. FlushInterval / StreamCloseDelay (single-argument scalars)
	edits = append(edits, diffScalarChild("flush_interval", flushDir, op.FlushInterval, up.FlushInterval, &bottomInserts)...)
	edits = append(edits, diffScalarChild("stream_close_delay", streamCloseDir, op.StreamCloseDelay, up.StreamCloseDelay, &bottomInserts)...)

	// 6. Transport HTTP
	if !reflect.DeepEqual(op.Transport, up.Transport) {
		if transportDir != nil && up.Transport == nil {
			edits = append(edits, byteEdit{Start: transportDir.LineSpan[0], End: transportDir.LineSpan[1], Text: ""})
		} else if transportDir != nil && up.Transport != nil {
			edits = append(edits, diffTransportInPlace(src, transportDir, op.Transport, up.Transport, childIndent)...)
		} else if transportDir == nil && up.Transport != nil {
			bottomInserts = append(bottomInserts, renderTransportHTTP(*up.Transport, childIndent))
		}
	}

	if len(bottomInserts) > 0 {
		insertAt := blockBottomInsertOffset(src, d.CloseBrace.Start)
		var sb strings.Builder
		if insertAt > d.OpenBrace.End && src[insertAt-1] != '\n' {
			sb.WriteByte('\n')
		}
		for _, line := range bottomInserts {
			sb.WriteString(childIndent)
			sb.WriteString(line)
			sb.WriteByte('\n')
		}
		edits = append(edits, byteEdit{Start: insertAt, End: insertAt, Text: sb.String()})
	}

	return edits, nil
}

func diffProxyHeaderOps(
	dirName string,
	childByID map[string]*Directive,
	origOps, updOps []HeaderOp,
	bottomInserts *[]string,
) []byteEdit {
	var edits []byteEdit
	origByID := make(map[string]HeaderOp)
	for _, o := range origOps {
		if o.ID != "" {
			origByID[o.ID] = o
		}
	}
	kept := make(map[string]bool)
	for _, u := range updOps {
		if ch := childByID[u.ID]; ch != nil {
			kept[u.ID] = true
			if origOp, ok := origByID[u.ID]; !ok || !reflect.DeepEqual(origOp, u) {
				edits = append(edits, byteEdit{
					Start: ch.Span[0],
					End:   ch.Span[1],
					Text:  dirName + " " + formatHeaderOp(u),
				})
			}
		} else {
			*bottomInserts = append(*bottomInserts, dirName+" "+formatHeaderOp(u))
		}
	}
	for _, o := range origOps {
		if !kept[o.ID] {
			if ch := childByID[o.ID]; ch != nil {
				edits = append(edits, byteEdit{Start: ch.LineSpan[0], End: ch.LineSpan[1], Text: ""})
			}
		}
	}
	return edits
}

func diffTransportInPlace(
	src string,
	trDir *Directive,
	orig, upd *ProxyTransportView,
	indent string,
) []byteEdit {
	var edits []byteEdit
	subIndent := indent + "\t"
	byName := make(map[string]*Directive)
	for _, ch := range trDir.Children {
		byName[ch.Name] = ch
	}
	var inserts []string

	syncScalar := func(name, oldVal, newVal string) {
		if oldVal == newVal {
			return
		}
		ch := byName[name]
		if ch != nil && newVal == "" {
			edits = append(edits, byteEdit{Start: ch.LineSpan[0], End: ch.LineSpan[1], Text: ""})
		} else if ch != nil && newVal != "" && len(ch.Args) == 1 {
			edits = append(edits, byteEdit{
				Start: ch.Args[0].Start,
				End:   ch.Args[0].End,
				Text:  FormatArg(newVal, ch.Args[0].Quote),
			})
		} else if ch == nil && newVal != "" {
			inserts = append(inserts, name+" "+FormatArg(newVal, ""))
		}
	}
	syncBool := func(name string, oldVal, newVal bool) {
		if oldVal == newVal {
			return
		}
		ch := byName[name]
		if ch != nil && !newVal {
			edits = append(edits, byteEdit{Start: ch.LineSpan[0], End: ch.LineSpan[1], Text: ""})
		} else if ch == nil && newVal {
			inserts = append(inserts, name)
		}
	}

	syncScalar("dial_timeout", orig.DialTimeout, upd.DialTimeout)
	syncScalar("read_timeout", orig.ReadTimeout, upd.ReadTimeout)
	syncScalar("write_timeout", orig.WriteTimeout, upd.WriteTimeout)
	syncBool("tls", orig.TLS, upd.TLS)
	syncScalar("tls_server_name", orig.TLSServerName, upd.TLSServerName)
	syncBool("tls_insecure_skip_verify", orig.TLSInsecureSkipVerify, upd.TLSInsecureSkipVerify)

	if len(inserts) > 0 {
		insertAt := blockBottomInsertOffset(src, trDir.CloseBrace.Start)
		var sb strings.Builder
		if insertAt > trDir.OpenBrace.End && src[insertAt-1] != '\n' {
			sb.WriteByte('\n')
		}
		for _, line := range inserts {
			sb.WriteString(subIndent)
			sb.WriteString(line)
			sb.WriteByte('\n')
		}
		edits = append(edits, byteEdit{Start: insertAt, End: insertAt, Text: sb.String()})
	}
	return edits
}

func diffHeaderBlockInPlace(src string, d *Directive, orig, upd RouteEntryView) ([]byteEdit, error) {
	var edits []byteEdit
	if orig.Matcher != upd.Matcher {
		if len(d.Args) == 1 && upd.Matcher != "" {
			edits = append(edits, byteEdit{
				Start: d.Args[0].Start,
				End:   d.Args[0].End,
				Text:  FormatArg(upd.Matcher, d.Args[0].Quote),
			})
		} else if len(d.Args) == 1 && upd.Matcher == "" {
			edits = append(edits, byteEdit{Start: d.NameToken.End, End: d.Args[0].End, Text: ""})
		} else if len(d.Args) == 0 && upd.Matcher != "" {
			edits = append(edits, byteEdit{Start: d.NameToken.End, End: d.NameToken.End, Text: " " + FormatArg(upd.Matcher, "")})
		}
	}

	childByID := make(map[string]*Directive)
	for _, ch := range d.Children {
		childByID[ch.ID] = ch
	}
	origByID := make(map[string]HeaderOp)
	for _, o := range orig.Header.Ops {
		if o.ID != "" {
			origByID[o.ID] = o
		}
	}

	kept := make(map[string]bool)
	var inserts []string
	for _, u := range upd.Header.Ops {
		if ch := childByID[u.ID]; ch != nil {
			kept[u.ID] = true
			if oo, ok := origByID[u.ID]; !ok || !reflect.DeepEqual(oo, u) {
				edits = append(edits, byteEdit{
					Start: ch.Span[0],
					End:   ch.Span[1],
					Text:  formatHeaderOp(u),
				})
			}
		} else {
			inserts = append(inserts, formatHeaderOp(u))
		}
	}
	for _, o := range orig.Header.Ops {
		if !kept[o.ID] {
			if ch := childByID[o.ID]; ch != nil {
				edits = append(edits, byteEdit{Start: ch.LineSpan[0], End: ch.LineSpan[1], Text: ""})
			}
		}
	}

	if len(inserts) > 0 {
		subIndent := d.Indent + "\t"
		insertAt := blockBottomInsertOffset(src, d.CloseBrace.Start)
		var sb strings.Builder
		if insertAt > d.OpenBrace.End && src[insertAt-1] != '\n' {
			sb.WriteByte('\n')
		}
		for _, line := range inserts {
			sb.WriteString(subIndent)
			sb.WriteString(line)
			sb.WriteByte('\n')
		}
		edits = append(edits, byteEdit{Start: insertAt, End: insertAt, Text: sb.String()})
	}

	return edits, nil
}

// ApplyGlobalUpdate surgically patches the main Caddyfile according to updated GlobalFileView.
// Returns originalSrc untouched if nothing changed.
func ApplyGlobalUpdate(originalSrc string, updated GlobalFileView) (string, error) {
	doc, err := Parse(originalSrc)
	if err != nil {
		return "", err
	}
	orig := ExtractGlobalFileView(doc)

	upd := updated
	normalizeGlobalFileView(&upd)

	if reflect.DeepEqual(orig, &upd) {
		return originalSrc, nil
	}

	var edits []byteEdit

	var globalItem *TopItem
	snippetByID := make(map[string]*TopItem)
	var snippetOrder []*TopItem
	importByID := make(map[string]*TopItem)
	siteByID := make(map[string]*TopItem)

	for _, it := range doc.Items {
		switch it.Kind {
		case TopGlobal:
			globalItem = it
		case TopSnippet:
			snippetByID[it.ID] = it
			snippetOrder = append(snippetOrder, it)
		case TopImport:
			importByID[it.ID] = it
		case TopSite:
			siteByID[it.ID] = it
		}
	}

	// 1. Global block
	if !reflect.DeepEqual(orig.Email, upd.Email) ||
		!reflect.DeepEqual(orig.Logs, upd.Logs) ||
		!reflect.DeepEqual(orig.Metrics, upd.Metrics) ||
		!reflect.DeepEqual(orig.Servers, upd.Servers) {
		if globalItem != nil {
			gEdits := diffGlobalBlock(originalSrc, globalItem, orig, &upd)
			edits = append(edits, gEdits...)
		} else {
			rendered := renderGlobalBlock(&upd)
			edits = append(edits, byteEdit{Start: 0, End: 0, Text: rendered + "\n\n"})
		}
	}

	// 2. Snippets
	if !reflect.DeepEqual(orig.Snippets, upd.Snippets) {
		origSnipByID := make(map[string]SnippetView)
		for _, s := range orig.Snippets {
			origSnipByID[s.ID] = s
		}
		kept := make(map[string]bool)
		var newSnippets []SnippetView

		for _, us := range upd.Snippets {
			if it := snippetByID[us.ID]; it != nil {
				kept[us.ID] = true
				os := origSnipByID[us.ID]
				if !reflect.DeepEqual(os, us) {
					edits = append(edits, byteEdit{
						Start: it.Span[0],
						End:   it.Span[1],
						Text:  renderSnippet(us),
					})
				}
			} else {
				newSnippets = append(newSnippets, us)
			}
		}
		for _, os := range orig.Snippets {
			if !kept[os.ID] {
				if it := snippetByID[os.ID]; it != nil {
					delStart := it.LineSpan[0]
					if delStart >= 2 && originalSrc[delStart-1] == '\n' && originalSrc[delStart-2] == '\n' {
						delStart--
					}
					edits = append(edits, byteEdit{Start: delStart, End: it.LineSpan[1], Text: ""})
				}
			}
		}
		if len(newSnippets) > 0 {
			insertAt := len(originalSrc)
			if len(snippetOrder) > 0 {
				insertAt = snippetOrder[len(snippetOrder)-1].LineSpan[1]
			} else if globalItem != nil {
				insertAt = globalItem.LineSpan[1]
			}
			var sb strings.Builder
			for _, ns := range newSnippets {
				sb.WriteByte('\n')
				sb.WriteString(renderSnippet(ns))
				sb.WriteByte('\n')
			}
			edits = append(edits, byteEdit{Start: insertAt, End: insertAt, Text: sb.String()})
		}
	}

	// 3. Top-level imports
	if !reflect.DeepEqual(orig.Imports, upd.Imports) {
		origImpByID := make(map[string]GlobalImportView)
		for _, im := range orig.Imports {
			origImpByID[im.ID] = im
		}
		kept := make(map[string]bool)
		for _, uim := range upd.Imports {
			if it := importByID[uim.ID]; it != nil {
				kept[uim.ID] = true
				if oim := origImpByID[uim.ID]; !reflect.DeepEqual(oim, uim) {
					edits = append(edits, byteEdit{
						Start: it.Span[0],
						End:   it.Span[1],
						Text:  renderGlobalImport(uim),
					})
				}
			} else {
				insertAt := len(originalSrc)
				edits = append(edits, byteEdit{
					Start: insertAt,
					End:   insertAt,
					Text:  "\n" + renderGlobalImport(uim) + "\n",
				})
			}
		}
		for _, oim := range orig.Imports {
			if !kept[oim.ID] {
				if it := importByID[oim.ID]; it != nil {
					edits = append(edits, byteEdit{Start: it.LineSpan[0], End: it.LineSpan[1], Text: ""})
				}
			}
		}
	}

	// 4. Fallback sites
	if !reflect.DeepEqual(orig.FallbackSites, upd.FallbackSites) {
		origSiteByID := make(map[string]SiteBlockView)
		for _, s := range orig.FallbackSites {
			origSiteByID[s.ID] = s
		}
		for _, us := range upd.FallbackSites {
			if it := siteByID[us.ID]; it != nil {
				os := origSiteByID[us.ID]
				if !reflect.DeepEqual(os, us) {
					sub, err := diffSingleSiteBlock(originalSrc, it, os, us)
					if err != nil {
						return "", err
					}
					edits = append(edits, sub...)
				}
			}
		}
	}

	return applyEdits(originalSrc, edits)
}

func diffGlobalBlock(src string, item *TopItem, orig, upd *GlobalFileView) []byteEdit {
	var edits []byteEdit
	dirByID := make(map[string]*Directive)
	for _, d := range item.Directives {
		dirByID[d.ID] = d
	}

	var topInserts []string
	var bottomInserts []string

	// Email
	if orig.Email != upd.Email {
		d := dirByID[orig.EmailID]
		if d != nil && upd.Email == "" {
			edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
		} else if d != nil && upd.Email != "" && len(d.Args) == 1 {
			edits = append(edits, byteEdit{
				Start: d.Args[0].Start,
				End:   d.Args[0].End,
				Text:  FormatArg(upd.Email, d.Args[0].Quote),
			})
		} else if d == nil && upd.Email != "" {
			topInserts = append(topInserts, "\temail "+FormatArg(upd.Email, "")+"\n")
		}
	}

	// Global Logs
	if !reflect.DeepEqual(orig.Logs, upd.Logs) {
		origLogByID := make(map[string]GlobalLogView)
		for _, l := range orig.Logs {
			origLogByID[l.ID] = l
		}
		kept := make(map[string]bool)
		for _, ul := range upd.Logs {
			if d := dirByID[ul.ID]; d != nil {
				kept[ul.ID] = true
				ol := origLogByID[ul.ID]
				if !reflect.DeepEqual(ol, ul) {
					edits = append(edits, byteEdit{
						Start: d.Span[0],
						End:   d.Span[1],
						Text:  renderGlobalLog(ul, "\t"),
					})
				}
			} else {
				bottomInserts = append(bottomInserts, renderGlobalLog(ul, "\t"))
			}
		}
		for _, ol := range orig.Logs {
			if !kept[ol.ID] {
				if d := dirByID[ol.ID]; d != nil {
					edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
				}
			}
		}
	}

	// Global Metrics
	if !reflect.DeepEqual(orig.Metrics, upd.Metrics) {
		d := dirByID[orig.Metrics.ID]
		if d != nil && !upd.Metrics.Enabled {
			edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
		} else if d != nil && upd.Metrics.Enabled {
			edits = append(edits, byteEdit{
				Start: d.Span[0],
				End:   d.Span[1],
				Text:  renderGlobalMetrics(upd.Metrics, "\t"),
			})
		} else if d == nil && upd.Metrics.Enabled {
			bottomInserts = append(bottomInserts, renderGlobalMetrics(upd.Metrics, "\t"))
		}
	}

	// Global Servers
	if !reflect.DeepEqual(orig.Servers, upd.Servers) {
		d := dirByID[orig.Servers.ID]
		if d != nil && !upd.Servers.Enabled {
			edits = append(edits, byteEdit{Start: d.LineSpan[0], End: d.LineSpan[1], Text: ""})
		} else if d != nil && upd.Servers.Enabled {
			edits = append(edits, byteEdit{
				Start: d.Span[0],
				End:   d.Span[1],
				Text:  renderGlobalServers(upd.Servers, "\t"),
			})
		} else if d == nil && upd.Servers.Enabled {
			bottomInserts = append(bottomInserts, renderGlobalServers(upd.Servers, "\t"))
		}
	}

	if len(topInserts) > 0 {
		topOff := blockTopInsertOffset(src, item.OpenBrace.End)
		edits = append(edits, byteEdit{
			Start: topOff,
			End:   topOff,
			Text:  strings.Join(topInserts, ""),
		})
	}
	if len(bottomInserts) > 0 {
		botOff := blockBottomInsertOffset(src, item.CloseBrace.Start)
		var sb strings.Builder
		if botOff > item.OpenBrace.End && src[botOff-1] != '\n' {
			sb.WriteByte('\n')
		}
		for _, b := range bottomInserts {
			sb.WriteString("\n\t")
			sb.WriteString(b)
			sb.WriteByte('\n')
		}
		edits = append(edits, byteEdit{Start: botOff, End: botOff, Text: sb.String()})
	}

	return edits
}

// --- Renderers for newly created or replaced AST nodes ---

func formatArgsList(args []string) string {
	parts := make([]string, len(args))
	for i, a := range args {
		parts[i] = FormatArg(a, "")
	}
	return strings.Join(parts, " ")
}

func formatSiteAddresses(addrs []string, multiline bool) string {
	if len(addrs) == 0 {
		return "http://"
	}
	if multiline && len(addrs) > 4 {
		// Group non-http:// and http:// onto clean lines if previously multiline
		var line1, line2 []string
		for _, a := range addrs {
			if strings.HasPrefix(a, "http://") {
				line2 = append(line2, a)
			} else {
				line1 = append(line1, a)
			}
		}
		if len(line1) > 0 && len(line2) > 0 {
			return strings.Join(line1, ", ") + ",\n" + strings.Join(line2, ", ")
		}
	}
	return strings.Join(addrs, ", ")
}

func renderSiteBlock(b SiteBlockView) string {
	var sb strings.Builder
	sb.WriteString(formatSiteAddresses(b.Addresses, len(b.Addresses) > 6))
	sb.WriteString(" {\n")
	if b.CommonLog.Enabled && b.CommonLog.LogName != "" {
		sb.WriteString("\timport common ")
		sb.WriteString(FormatArg(b.CommonLog.LogName, ""))
		sb.WriteByte('\n')
	}
	if b.TLS.Mode != "" && b.TLS.Mode != "auto" {
		sb.WriteByte('\t')
		sb.WriteString(renderTLSDirective(b.TLS, "\t"))
		sb.WriteByte('\n')
	}
	if b.Encode.Enabled && len(b.Encode.Algorithms) > 0 {
		sb.WriteString("\tencode ")
		sb.WriteString(formatArgsList(b.Encode.Algorithms))
		sb.WriteByte('\n')
	}
	if b.Root.Enabled && b.Root.Path != "" {
		m := b.Root.Matcher
		if m == "" {
			m = "*"
		}
		sb.WriteString(fmt.Sprintf("\troot %s %s\n", FormatArg(m, ""), FormatArg(b.Root.Path, "")))
	}
	if b.RequestBody.Enabled && b.RequestBody.MaxSize != "" {
		sb.WriteString(fmt.Sprintf("\trequest_body {\n\t\tmax_size %s\n\t}\n", FormatArg(b.RequestBody.MaxSize, "")))
	}
	if b.CustomLog.Enabled && b.CustomLog.OutputFile != "" {
		sb.WriteByte('\t')
		sb.WriteString(renderCustomLog(b.CustomLog, "\t"))
		sb.WriteByte('\n')
	}
	for _, e := range b.Entries {
		sb.WriteByte('\t')
		sb.WriteString(renderRouteEntry(e, "\t"))
		sb.WriteByte('\n')
	}
	sb.WriteByte('}')
	return sb.String()
}

func renderTLSDirective(tls TLSSetting, indent string) string {
	switch tls.Mode {
	case "internal":
		return "tls internal"
	case "custom_files":
		return fmt.Sprintf("tls %s %s", FormatArg(tls.CertFile, ""), FormatArg(tls.KeyFile, ""))
	case "raw":
		if strings.TrimSpace(tls.Raw) != "" {
			return tls.Raw
		}
	}
	return "tls internal"
}

func renderCustomLog(cl CustomLogSetting, indent string) string {
	var sb strings.Builder
	sb.WriteString("log {\n")
	sb.WriteString(indent + "\toutput file " + FormatArg(cl.OutputFile, ""))
	if cl.RollSize != "" || cl.RollKeep != "" {
		sb.WriteString(" {\n")
		if cl.RollSize != "" {
			sb.WriteString(indent + "\t\troll_size " + FormatArg(cl.RollSize, "") + "\n")
		}
		if cl.RollKeep != "" {
			sb.WriteString(indent + "\t\troll_keep " + FormatArg(cl.RollKeep, "") + "\n")
		}
		sb.WriteString(indent + "\t}\n")
	} else {
		sb.WriteByte('\n')
	}
	sb.WriteString(indent + "}")
	return sb.String()
}

func renderRouteEntry(e RouteEntryView, indent string) string {
	switch e.Kind {
	case "matcher":
		if e.MatcherDef == nil {
			return "@matcher path /"
		}
		if e.MatcherDef.Type == "block" && e.MatcherDef.RawBlock != "" {
			return e.MatcherDef.RawBlock
		}
		name := e.MatcherDef.Name
		if !strings.HasPrefix(name, "@") {
			name = "@" + name
		}
		parts := []string{name, e.MatcherDef.Type}
		for _, a := range e.MatcherDef.Args {
			parts = append(parts, FormatArg(a, ""))
		}
		return strings.Join(parts, " ")

	case "handle", "handle_path":
		var sb strings.Builder
		sb.WriteString(e.Kind)
		if e.Matcher != "" {
			sb.WriteByte(' ')
			sb.WriteString(FormatArg(e.Matcher, ""))
		}
		sb.WriteString(" {\n")
		childIndent := indent + "\t"
		for _, ch := range e.Children {
			sb.WriteString(childIndent)
			sb.WriteString(renderRouteEntry(ch, childIndent))
			sb.WriteByte('\n')
		}
		sb.WriteString(indent + "}")
		return sb.String()

	case "reverse_proxy":
		if e.Proxy == nil {
			return "reverse_proxy 127.0.0.1:8080"
		}
		return renderReverseProxy(e.Matcher, *e.Proxy, indent)

	case "import":
		parts := []string{"import", FormatArg(e.ImportName, "")}
		for _, a := range e.ImportArgs {
			parts = append(parts, FormatArg(a, ""))
		}
		return strings.Join(parts, " ")

	case "file_server":
		var sb strings.Builder
		sb.WriteString("file_server")
		if e.Matcher != "" {
			sb.WriteByte(' ')
			sb.WriteString(FormatArg(e.Matcher, ""))
		}
		if e.FileServer != nil && (len(e.FileServer.Index) > 0 || e.FileServer.Browse) {
			sb.WriteString(" {\n")
			if len(e.FileServer.Index) > 0 {
				sb.WriteString(indent + "\tindex " + formatArgsList(e.FileServer.Index) + "\n")
			}
			if e.FileServer.Browse {
				sb.WriteString(indent + "\tbrowse\n")
			}
			sb.WriteString(indent + "}")
		}
		return sb.String()

	case "try_files":
		return "try_files " + formatArgsList(e.TryFiles)

	case "rewrite":
		m := e.Matcher
		if m == "" {
			m = "*"
		}
		return fmt.Sprintf("rewrite %s %s", FormatArg(m, ""), FormatArg(e.RewriteTo, ""))

	case "redir":
		parts := []string{"redir"}
		if e.Matcher != "" {
			parts = append(parts, FormatArg(e.Matcher, ""))
		}
		parts = append(parts, FormatArg(e.RedirTo, ""))
		if e.RedirCode != "" {
			parts = append(parts, FormatArg(e.RedirCode, ""))
		}
		return strings.Join(parts, " ")

	case "header":
		if e.Header == nil {
			return "header -Via"
		}
		if !e.Header.IsBlock && len(e.Header.Ops) == 1 {
			parts := []string{"header"}
			if e.Matcher != "" {
				parts = append(parts, FormatArg(e.Matcher, ""))
			}
			parts = append(parts, formatHeaderOp(e.Header.Ops[0]))
			return strings.Join(parts, " ")
		}
		var sb strings.Builder
		sb.WriteString("header")
		if e.Matcher != "" {
			sb.WriteByte(' ')
			sb.WriteString(FormatArg(e.Matcher, ""))
		}
		sb.WriteString(" {\n")
		for _, op := range e.Header.Ops {
			sb.WriteString(indent + "\t" + formatHeaderOp(op) + "\n")
		}
		sb.WriteString(indent + "}")
		return sb.String()

	case "respond":
		parts := []string{"respond"}
		if e.Matcher != "" {
			parts = append(parts, FormatArg(e.Matcher, ""))
		}
		if e.Respond != nil {
			if e.Respond.Body != "" {
				parts = append(parts, FormatArg(e.Respond.Body, e.Respond.BodyQuote))
			}
			if e.Respond.Status != "" {
				parts = append(parts, FormatArg(e.Respond.Status, ""))
			}
		}
		return strings.Join(parts, " ")

	case "metrics":
		if e.Matcher != "" {
			return "metrics " + FormatArg(e.Matcher, "")
		}
		return "metrics"

	default:
		if strings.TrimSpace(e.RawText) != "" {
			return e.RawText
		}
		return e.RawName
	}
}

func renderSnippetCall(sc SnippetCallView) string {
	parts := []string{"import", FormatArg(sc.Name, "")}
	for _, a := range sc.Args {
		parts = append(parts, FormatArg(a, ""))
	}
	return strings.Join(parts, " ")
}

func formatHeaderOp(op HeaderOp) string {
	field := op.Field
	switch op.Op {
	case "delete":
		if !strings.HasPrefix(field, "-") {
			field = "-" + field
		}
		return FormatArg(field, "")
	case "add":
		if !strings.HasPrefix(field, "+") {
			field = "+" + field
		}
	}
	return FormatArg(field, "") + " " + FormatArg(op.Value, op.Quote)
}

// RenderReverseProxy renders a reverse_proxy directive (and its body, if any)
// at the given indentation. The first line carries no leading indent.
func RenderReverseProxy(matcher string, rp ReverseProxyView, indent string) string {
	return renderReverseProxy(matcher, rp, indent)
}

func renderReverseProxy(matcher string, rp ReverseProxyView, indent string) string {
	var sb strings.Builder
	sb.WriteString("reverse_proxy")
	if matcher != "" {
		sb.WriteByte(' ')
		sb.WriteString(FormatArg(matcher, ""))
	}
	for _, u := range rp.Upstreams {
		sb.WriteByte(' ')
		sb.WriteString(FormatArg(u, ""))
	}

	hasBody := len(rp.Imports) > 0 || len(rp.HeadersUp) > 0 || len(rp.HeadersDown) > 0 ||
		rp.FlushInterval != "" || rp.StreamCloseDelay != "" || rp.Transport != nil || len(rp.ExtraRaw) > 0
	if !hasBody {
		return sb.String()
	}

	childIndent := indent + "\t"
	sb.WriteString(" {\n")
	for _, imp := range rp.Imports {
		sb.WriteString(childIndent + renderSnippetCall(imp) + "\n")
	}
	for _, hu := range rp.HeadersUp {
		sb.WriteString(childIndent + "header_up " + formatHeaderOp(hu) + "\n")
	}
	for _, hd := range rp.HeadersDown {
		sb.WriteString(childIndent + "header_down " + formatHeaderOp(hd) + "\n")
	}
	if rp.FlushInterval != "" {
		sb.WriteString(childIndent + "flush_interval " + FormatArg(rp.FlushInterval, "") + "\n")
	}
	if rp.StreamCloseDelay != "" {
		sb.WriteString(childIndent + "stream_close_delay " + FormatArg(rp.StreamCloseDelay, "") + "\n")
	}
	if rp.Transport != nil {
		sb.WriteString(childIndent + renderTransportHTTP(*rp.Transport, childIndent) + "\n")
	}
	for _, ex := range rp.ExtraRaw {
		sb.WriteString(childIndent + ex.Text + "\n")
	}
	sb.WriteString(indent + "}")
	return sb.String()
}

func renderTransportHTTP(tr ProxyTransportView, indent string) string {
	var sb strings.Builder
	sb.WriteString("transport http {\n")
	sub := indent + "\t"
	if tr.DialTimeout != "" {
		sb.WriteString(sub + "dial_timeout " + FormatArg(tr.DialTimeout, "") + "\n")
	}
	if tr.ReadTimeout != "" {
		sb.WriteString(sub + "read_timeout " + FormatArg(tr.ReadTimeout, "") + "\n")
	}
	if tr.WriteTimeout != "" {
		sb.WriteString(sub + "write_timeout " + FormatArg(tr.WriteTimeout, "") + "\n")
	}
	if tr.TLS {
		sb.WriteString(sub + "tls\n")
	}
	if tr.TLSServerName != "" {
		sb.WriteString(sub + "tls_server_name " + FormatArg(tr.TLSServerName, "") + "\n")
	}
	if tr.TLSInsecureSkipVerify {
		sb.WriteString(sub + "tls_insecure_skip_verify\n")
	}
	sb.WriteString(indent + "}")
	return sb.String()
}

func renderGlobalBlock(g *GlobalFileView) string {
	var sb strings.Builder
	sb.WriteString("{\n")
	if g.Email != "" {
		sb.WriteString("\temail " + FormatArg(g.Email, "") + "\n")
	}
	for _, l := range g.Logs {
		sb.WriteString("\n\t" + renderGlobalLog(l, "\t") + "\n")
	}
	if g.Metrics.Enabled {
		sb.WriteString("\n\t" + renderGlobalMetrics(g.Metrics, "\t") + "\n")
	}
	if g.Servers.Enabled {
		sb.WriteString("\n\t" + renderGlobalServers(g.Servers, "\t") + "\n")
	}
	for _, ex := range g.ExtraGlobal {
		sb.WriteString("\t" + ex.Text + "\n")
	}
	sb.WriteString("}")
	return sb.String()
}

func renderGlobalLog(l GlobalLogView, indent string) string {
	var sb strings.Builder
	sb.WriteString("log")
	if l.Name != "" {
		sb.WriteByte(' ')
		sb.WriteString(FormatArg(l.Name, ""))
	}
	sb.WriteString(" {\n")
	sub := indent + "\t"
	if l.OutputFile != "" {
		sb.WriteString(sub + "output file " + FormatArg(l.OutputFile, ""))
		if l.RollSize != "" || l.RollKeep != "" || l.RollKeepFor != "" {
			sb.WriteString(" {\n")
			if l.RollSize != "" {
				sb.WriteString(sub + "\troll_size " + FormatArg(l.RollSize, "") + "\n")
			}
			if l.RollKeep != "" {
				sb.WriteString(sub + "\troll_keep " + FormatArg(l.RollKeep, "") + "\n")
			}
			if l.RollKeepFor != "" {
				sb.WriteString(sub + "\troll_keep_for " + FormatArg(l.RollKeepFor, "") + "\n")
			}
			sb.WriteString(sub + "}\n")
		} else {
			sb.WriteByte('\n')
		}
	}
	if len(l.Include) > 0 {
		sb.WriteString(sub + "include " + formatArgsList(l.Include) + "\n")
	}
	if len(l.Exclude) > 0 {
		sb.WriteString(sub + "exclude " + formatArgsList(l.Exclude) + "\n")
	}
	sb.WriteString(indent + "}")
	return sb.String()
}

func renderGlobalMetrics(m GlobalMetricsView, indent string) string {
	if !m.PerHost {
		return "metrics"
	}
	return "metrics {\n" + indent + "\tper_host\n" + indent + "}"
}

func renderGlobalServers(s GlobalServersView, indent string) string {
	if s.TrustedMode == "raw" && s.RawBlock != "" {
		return s.RawBlock
	}
	var sb strings.Builder
	sb.WriteString("servers {\n")
	sub := indent + "\t"
	switch s.TrustedMode {
	case "combine":
		sb.WriteString(sub + "trusted_proxies combine {\n")
		if s.UseCloudflare {
			sb.WriteString(sub + "\tcloudflare\n")
		}
		if len(s.StaticRanges) > 0 {
			sb.WriteString(sub + "\tstatic " + formatArgsList(s.StaticRanges) + "\n")
		}
		sb.WriteString(sub + "}\n")
	case "cloudflare":
		sb.WriteString(sub + "trusted_proxies cloudflare\n")
	case "static":
		if len(s.StaticRanges) > 0 {
			sb.WriteString(sub + "trusted_proxies static " + formatArgsList(s.StaticRanges) + "\n")
		}
	}
	if len(s.ClientIPHeaders) > 0 {
		sb.WriteString(sub + "client_ip_headers " + formatArgsList(s.ClientIPHeaders) + "\n")
	}
	sb.WriteString(indent + "}")
	return sb.String()
}

func renderSnippet(s SnippetView) string {
	var sb strings.Builder
	sb.WriteString("(" + s.Name + ") {\n")
	lines := strings.Split(strings.Trim(s.Body, "\r\n"), "\n")
	for _, l := range lines {
		if strings.TrimSpace(l) == "" {
			sb.WriteByte('\n')
		} else {
			sb.WriteByte('\t')
			sb.WriteString(l)
			sb.WriteByte('\n')
		}
	}
	sb.WriteByte('}')
	return sb.String()
}

func renderGlobalImport(im GlobalImportView) string {
	parts := []string{"import", FormatArg(im.Pattern, "")}
	for _, a := range im.Args {
		parts = append(parts, FormatArg(a, ""))
	}
	return strings.Join(parts, " ")
}
