package caddyfile

import (
	"fmt"
	"strings"
)

type TopItemKind string

const (
	TopGlobal  TopItemKind = "global"
	TopSnippet TopItemKind = "snippet"
	TopImport  TopItemKind = "import"
	TopSite    TopItemKind = "site"
)

type Document struct {
	Source          string     `json:"-"`
	EffectiveSource string     `json:"-"`
	Disabled        bool       `json:"disabled"`
	Items           []*TopItem `json:"items"`
}

type TopItem struct {
	ID           string       `json:"id"`
	Kind         TopItemKind  `json:"kind"`
	SnippetName  string       `json:"snippetName,omitempty"`
	HeaderTokens []Token      `json:"headerTokens,omitempty"`
	HeaderSpan   [2]int       `json:"headerSpan"`
	HasBlock     bool         `json:"hasBlock"`
	OpenBrace    Token        `json:"openBrace,omitempty"`
	CloseBrace   Token        `json:"closeBrace,omitempty"`
	Directives   []*Directive `json:"directives,omitempty"`
	Span         [2]int       `json:"span"`
	LineSpan     [2]int       `json:"lineSpan"`
}

type Directive struct {
	ID         string       `json:"id"`
	Name       string       `json:"name"`
	NameToken  Token        `json:"nameToken"`
	Args       []Token      `json:"args,omitempty"`
	HasBlock   bool         `json:"hasBlock"`
	OpenBrace  Token        `json:"openBrace,omitempty"`
	CloseBrace Token        `json:"closeBrace,omitempty"`
	Children   []*Directive `json:"children,omitempty"`
	Indent     string       `json:"indent"`
	Span       [2]int       `json:"span"`
	LineSpan   [2]int       `json:"lineSpan"`
}

// DetectDisabledSite checks whether a site file has every non-empty line commented out,
// and whether stripping one leading '#' / '# ' produces valid site block(s).
func DetectDisabledSite(src string) (bool, string) {
	if strings.TrimSpace(src) == "" {
		return false, src
	}
	lines := strings.Split(src, "\n")
	hasNonEmpty := false
	uncommented := make([]string, len(lines))

	for idx, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			uncommented[idx] = line
			continue
		}
		hasNonEmpty = true
		// Find first non-space/tab char
		wsEnd := 0
		for wsEnd < len(line) && (line[wsEnd] == ' ' || line[wsEnd] == '\t') {
			wsEnd++
		}
		if wsEnd >= len(line) || line[wsEnd] != '#' {
			return false, src
		}
		rest := line[wsEnd+1:]
		if strings.HasPrefix(rest, " ") {
			rest = rest[1:]
		}
		uncommented[idx] = line[:wsEnd] + rest
	}
	if !hasNonEmpty {
		return false, src
	}
	candidate := strings.Join(uncommented, "\n")
	doc, err := parseActive(candidate)
	if err != nil {
		return false, src
	}
	siteCount := 0
	for _, item := range doc.Items {
		if item.Kind == TopSite {
			siteCount++
		}
	}
	if siteCount == 0 {
		return false, src
	}
	return true, candidate
}

// CommentSite comments out all non-empty lines of a site file cleanly.
func CommentSite(src string) string {
	lines := strings.Split(src, "\n")
	out := make([]string, len(lines))
	for i, line := range lines {
		if strings.TrimSpace(line) == "" {
			out[i] = line
			continue
		}
		out[i] = "# " + line
	}
	return strings.Join(out, "\n")
}

// UncommentSite strips one layer of leading '# ' or '#' from each non-empty line.
func UncommentSite(src string) string {
	isDis, un := DetectDisabledSite(src)
	if isDis {
		return un
	}
	lines := strings.Split(src, "\n")
	out := make([]string, len(lines))
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			out[i] = line
			continue
		}
		wsEnd := 0
		for wsEnd < len(line) && (line[wsEnd] == ' ' || line[wsEnd] == '\t') {
			wsEnd++
		}
		if wsEnd < len(line) && line[wsEnd] == '#' {
			rest := line[wsEnd+1:]
			if strings.HasPrefix(rest, " ") {
				rest = rest[1:]
			}
			out[i] = line[:wsEnd] + rest
		} else {
			out[i] = line
		}
	}
	return strings.Join(out, "\n")
}

// Parse parses a Caddyfile (or site file, including whole-commented disabled site files).
func Parse(src string) (*Document, error) {
	if isDisabled, uncommented := DetectDisabledSite(src); isDisabled {
		doc, err := parseActive(uncommented)
		if err != nil {
			return nil, err
		}
		doc.Source = src
		doc.EffectiveSource = uncommented
		doc.Disabled = true
		return doc, nil
	}
	doc, err := parseActive(src)
	if err != nil {
		return nil, err
	}
	doc.Source = src
	doc.EffectiveSource = src
	doc.Disabled = false
	return doc, nil
}

func parseActive(src string) (*Document, error) {
	tokens, err := Lex(src)
	if err != nil {
		return nil, err
	}
	p := &parser{
		src:    src,
		tokens: tokens,
		pos:    0,
	}
	items, err := p.parseTopLevel()
	if err != nil {
		return nil, err
	}
	return &Document{
		Source:          src,
		EffectiveSource: src,
		Items:           items,
	}, nil
}

type parser struct {
	src    string
	tokens []Token
	pos    int
}

func (p *parser) peek() Token {
	if p.pos >= len(p.tokens) {
		return p.tokens[len(p.tokens)-1]
	}
	return p.tokens[p.pos]
}

func (p *parser) next() Token {
	t := p.peek()
	if p.pos < len(p.tokens)-1 {
		p.pos++
	}
	return t
}

func (p *parser) skipTrivia() {
	for {
		k := p.peek().Kind
		if k == TokenNewline || k == TokenComment {
			p.next()
			continue
		}
		break
	}
}

func computeLineSpan(src string, start, end int) ([2]int, string) {
	lineStart := start
	for lineStart > 0 && (src[lineStart-1] == ' ' || src[lineStart-1] == '\t') {
		lineStart--
	}
	indent := ""
	if lineStart == 0 || src[lineStart-1] == '\n' {
		indent = src[lineStart:start]
	} else {
		// Not first token on the line
		lineStart = start
	}

	lineEnd := end
	for lineEnd < len(src) && (src[lineEnd] == ' ' || src[lineEnd] == '\t') {
		lineEnd++
	}
	// Include same-line trailing comment if present
	if lineEnd < len(src) && src[lineEnd] == '#' {
		for lineEnd < len(src) && src[lineEnd] != '\n' {
			lineEnd++
		}
	}
	if lineEnd < len(src) && src[lineEnd] == '\r' {
		lineEnd++
	}
	if lineEnd < len(src) && src[lineEnd] == '\n' {
		lineEnd++
	}
	return [2]int{lineStart, lineEnd}, indent
}

func (p *parser) parseTopLevel() ([]*TopItem, error) {
	var items []*TopItem
	var siteIdx, snippetIdx, importIdx int

	for {
		p.skipTrivia()
		tok := p.peek()
		if tok.Kind == TokenEOF {
			break
		}
		if tok.Kind == TokenRBrace {
			return nil, fmt.Errorf("unexpected '}' at line %d, col %d", tok.Line, tok.Col)
		}

		// Case 1: Global options block '{ ... }' (must be first item)
		if tok.Kind == TokenLBrace {
			if len(items) > 0 {
				return nil, fmt.Errorf("global options block must be first in Caddyfile (line %d)", tok.Line)
			}
			openTok := p.next()
			dirs, closeTok, err := p.parseBlockBody("global")
			if err != nil {
				return nil, err
			}
			span := [2]int{openTok.Start, closeTok.End}
			lineSpan, _ := computeLineSpan(p.src, span[0], span[1])
			items = append(items, &TopItem{
				ID:         "global",
				Kind:       TopGlobal,
				HeaderSpan: [2]int{openTok.Start, openTok.Start},
				HasBlock:   true,
				OpenBrace:  openTok,
				CloseBrace: closeTok,
				Directives: dirs,
				Span:       span,
				LineSpan:   lineSpan,
			})
			continue
		}

		// Case 2: Top-level 'import <pattern> [args...]' (single line, no '{')
		if tok.Kind == TokenWord && tok.Value == "import" && tok.Quote == "" {
			savedPos := p.pos
			nameTok := p.next()
			var args []Token
			hasBrace := false
			for {
				t := p.peek()
				if t.Kind == TokenNewline || t.Kind == TokenComment || t.Kind == TokenEOF {
					break
				}
				if t.Kind == TokenLBrace {
					hasBrace = true
					break
				}
				args = append(args, p.next())
			}
			if !hasBrace && len(args) > 0 {
				endOff := args[len(args)-1].End
				span := [2]int{nameTok.Start, endOff}
				lineSpan, _ := computeLineSpan(p.src, span[0], span[1])
				hdrTokens := append([]Token{nameTok}, args...)
				id := fmt.Sprintf("import[%d]", importIdx)
				importIdx++
				items = append(items, &TopItem{
					ID:           id,
					Kind:         TopImport,
					HeaderTokens: hdrTokens,
					HeaderSpan:   span,
					HasBlock:     false,
					Span:         span,
					LineSpan:     lineSpan,
				})
				continue
			}
			p.pos = savedPos
		}

		// Case 3: Snippet '(name) { ... }' or Site block 'addr1, addr2 { ... }'
		var headerTokens []Token
		for {
			t := p.peek()
			if t.Kind == TokenEOF {
				return nil, fmt.Errorf("unexpected EOF while reading site block header starting at line %d", tok.Line)
			}
			if t.Kind == TokenLBrace {
				break
			}
			if t.Kind == TokenRBrace {
				return nil, fmt.Errorf("unexpected '}' in site header at line %d", t.Line)
			}
			if t.Kind == TokenNewline || t.Kind == TokenComment {
				// Allow multi-line address lists (e.g. trailing comma or newline before '{')
				p.next()
				continue
			}
			headerTokens = append(headerTokens, p.next())
		}

		if len(headerTokens) == 0 {
			return nil, fmt.Errorf("empty block header at line %d", tok.Line)
		}
		openTok := p.next() // consume '{'
		headerSpan := [2]int{headerTokens[0].Start, headerTokens[len(headerTokens)-1].End}

		// Determine if snippet '(name)'
		if len(headerTokens) == 1 && headerTokens[0].Quote == "" &&
			strings.HasPrefix(headerTokens[0].Value, "(") &&
			strings.HasSuffix(headerTokens[0].Value, ")") &&
			len(headerTokens[0].Value) > 2 {
			snipName := headerTokens[0].Value[1 : len(headerTokens[0].Value)-1]
			id := fmt.Sprintf("snippet[%d]", snippetIdx)
			snippetIdx++
			dirs, closeTok, err := p.parseBlockBody(id)
			if err != nil {
				return nil, err
			}
			span := [2]int{headerTokens[0].Start, closeTok.End}
			lineSpan, _ := computeLineSpan(p.src, span[0], span[1])
			items = append(items, &TopItem{
				ID:           id,
				Kind:         TopSnippet,
				SnippetName:  snipName,
				HeaderTokens: headerTokens,
				HeaderSpan:   headerSpan,
				HasBlock:     true,
				OpenBrace:    openTok,
				CloseBrace:   closeTok,
				Directives:   dirs,
				Span:         span,
				LineSpan:     lineSpan,
			})
			continue
		}

		// Otherwise SiteBlock
		id := fmt.Sprintf("site[%d]", siteIdx)
		siteIdx++
		dirs, closeTok, err := p.parseBlockBody(id)
		if err != nil {
			return nil, err
		}
		span := [2]int{headerTokens[0].Start, closeTok.End}
		lineSpan, _ := computeLineSpan(p.src, span[0], span[1])
		items = append(items, &TopItem{
			ID:           id,
			Kind:         TopSite,
			HeaderTokens: headerTokens,
			HeaderSpan:   headerSpan,
			HasBlock:     true,
			OpenBrace:    openTok,
			CloseBrace:   closeTok,
			Directives:   dirs,
			Span:         span,
			LineSpan:     lineSpan,
		})
	}

	return items, nil
}

func (p *parser) parseBlockBody(parentID string) ([]*Directive, Token, error) {
	var dirs []*Directive
	dirIdx := 0

	for {
		p.skipTrivia()
		tok := p.peek()
		if tok.Kind == TokenEOF {
			return nil, tok, fmt.Errorf("unclosed '{' in %s: unexpected EOF", parentID)
		}
		if tok.Kind == TokenRBrace {
			closeTok := p.next()
			return dirs, closeTok, nil
		}
		if tok.Kind != TokenWord {
			return nil, tok, fmt.Errorf("unexpected token %q at line %d, col %d", tok.Raw, tok.Line, tok.Col)
		}

		nameTok := p.next()
		var args []Token
		hasBlock := false
		var openTok, closeTok Token
		var children []*Directive

		id := fmt.Sprintf("%s/dir[%d]", parentID, dirIdx)
		dirIdx++

		for {
			t := p.peek()
			if t.Kind == TokenNewline || t.Kind == TokenComment || t.Kind == TokenEOF || t.Kind == TokenRBrace {
				break
			}
			if t.Kind == TokenLBrace {
				hasBlock = true
				openTok = p.next()
				var err error
				children, closeTok, err = p.parseBlockBody(id)
				if err != nil {
					return nil, closeTok, err
				}
				break
			}
			args = append(args, p.next())
		}

		endOff := nameTok.End
		if hasBlock {
			endOff = closeTok.End
		} else if len(args) > 0 {
			endOff = args[len(args)-1].End
		}
		span := [2]int{nameTok.Start, endOff}
		lineSpan, indent := computeLineSpan(p.src, span[0], span[1])

		dirs = append(dirs, &Directive{
			ID:         id,
			Name:       nameTok.Value,
			NameToken:  nameTok,
			Args:       args,
			HasBlock:   hasBlock,
			OpenBrace:  openTok,
			CloseBrace: closeTok,
			Children:   children,
			Indent:     indent,
			Span:       span,
			LineSpan:   lineSpan,
		})
	}
}

// ParseSiteAddresses extracts clean site addresses from HeaderTokens (splitting/trimming commas).
func ParseSiteAddresses(tokens []Token) []string {
	var addrs []string
	for _, t := range tokens {
		parts := strings.Split(t.Value, ",")
		for _, part := range parts {
			a := strings.TrimSpace(part)
			if a != "" {
				addrs = append(addrs, a)
			}
		}
	}
	return addrs
}
