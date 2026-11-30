package caddyfile

import (
	"strings"
)

type TokenKind int

const (
	TokenEOF TokenKind = iota
	TokenWord
	TokenLBrace
	TokenRBrace
	TokenNewline
	TokenComment
)

type Token struct {
	Kind  TokenKind `json:"kind"`
	Raw   string    `json:"raw"`
	Value string    `json:"value"`
	Quote string    `json:"quote,omitempty"` // "", "\"", "`"
	Start int       `json:"start"`
	End   int       `json:"end"`
	Line  int       `json:"line"`
	Col   int       `json:"col"`
}

// Lex tokenizes a Caddyfile string losslessly, recording exact byte offsets [Start, End)
// and 1-based line/column positions for every token, newline, and comment.
func Lex(src string) ([]Token, error) {
	var tokens []Token
	n := len(src)
	i := 0
	line := 1
	col := 1

	isHorizWS := func(b byte) bool {
		return b == ' ' || b == '\t' || b == '\r'
	}
	isWS := func(b byte) bool {
		return b == ' ' || b == '\t' || b == '\r' || b == '\n'
	}

	for i < n {
		ch := src[i]

		// Horizontal whitespace
		if ch == ' ' || ch == '\t' {
			i++
			col++
			continue
		}
		if ch == '\r' {
			if i+1 < n && src[i+1] == '\n' {
				tokens = append(tokens, Token{
					Kind:  TokenNewline,
					Raw:   "\r\n",
					Value: "\n",
					Start: i,
					End:   i + 2,
					Line:  line,
					Col:   col,
				})
				i += 2
				line++
				col = 1
				continue
			}
			i++
			col++
			continue
		}

		// Newline
		if ch == '\n' {
			tokens = append(tokens, Token{
				Kind:  TokenNewline,
				Raw:   "\n",
				Value: "\n",
				Start: i,
				End:   i + 1,
				Line:  line,
				Col:   col,
			})
			i++
			line++
			col = 1
			continue
		}

		// Comment: '#' at start of file or preceded by whitespace
		if ch == '#' && (i == 0 || isWS(src[i-1])) {
			start := i
			startCol := col
			for i < n && src[i] != '\n' && src[i] != '\r' {
				i++
				col++
			}
			raw := src[start:i]
			tokens = append(tokens, Token{
				Kind:  TokenComment,
				Raw:   raw,
				Value: raw,
				Start: start,
				End:   i,
				Line:  line,
				Col:   startCol,
			})
			continue
		}

		// Standalone '{' or '}' (preceded by BOF/WS and followed by EOF/WS)
		if (ch == '{' || ch == '}') && (i == 0 || isWS(src[i-1])) && (i+1 == n || isWS(src[i+1])) {
			kind := TokenLBrace
			if ch == '}' {
				kind = TokenRBrace
			}
			tokens = append(tokens, Token{
				Kind:  kind,
				Raw:   string(ch),
				Value: string(ch),
				Start: i,
				End:   i + 1,
				Line:  line,
				Col:   col,
			})
			i++
			col++
			continue
		}

		// Double-quoted string
		if ch == '"' {
			start := i
			startLine := line
			startCol := col
			i++
			col++
			var sb strings.Builder
			for i < n {
				c := src[i]
				if c == '\\' && i+1 < n {
					next := src[i+1]
					if next == '"' || next == '\\' {
						sb.WriteByte(next)
						i += 2
						col += 2
						continue
					}
				}
				if c == '"' {
					i++
					col++
					break
				}
				if c == '\n' {
					sb.WriteByte(c)
					i++
					line++
					col = 1
					continue
				}
				sb.WriteByte(c)
				i++
				col++
			}
			tokens = append(tokens, Token{
				Kind:  TokenWord,
				Raw:   src[start:i],
				Value: sb.String(),
				Quote: "\"",
				Start: start,
				End:   i,
				Line:  startLine,
				Col:   startCol,
			})
			continue
		}

		// Backtick raw string
		if ch == '`' {
			start := i
			startLine := line
			startCol := col
			i++
			col++
			valStart := i
			for i < n && src[i] != '`' {
				if src[i] == '\n' {
					line++
					col = 1
				} else {
					col++
				}
				i++
			}
			valEnd := i
			if i < n && src[i] == '`' {
				i++
				col++
			}
			tokens = append(tokens, Token{
				Kind:  TokenWord,
				Raw:   src[start:i],
				Value: src[valStart:valEnd],
				Quote: "`",
				Start: start,
				End:   i,
				Line:  startLine,
				Col:   startCol,
			})
			continue
		}

		// Regular unquoted word (note: may contain '{...}' placeholders like {args[0]} or {$METRICS_TOKEN})
		start := i
		startCol := col
		for i < n && !isHorizWS(src[i]) && src[i] != '\n' {
			i++
			col++
		}
		raw := src[start:i]
		tokens = append(tokens, Token{
			Kind:  TokenWord,
			Raw:   raw,
			Value: raw,
			Start: start,
			End:   i,
			Line:  line,
			Col:   startCol,
		})
	}

	tokens = append(tokens, Token{
		Kind:  TokenEOF,
		Start: n,
		End:   n,
		Line:  line,
		Col:   col,
	})
	return tokens, nil
}

// FormatArg formats a Caddyfile token value, quoting if needed or respecting preferred quote style.
func FormatArg(val string, preferredQuote string) string {
	if preferredQuote == "`" && !strings.Contains(val, "`") {
		return "`" + val + "`"
	}
	needsQuote := val == "" || preferredQuote == "\""
	if !needsQuote {
		for i := 0; i < len(val); i++ {
			c := val[i]
			if c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '"' || c == '#' {
				needsQuote = true
				break
			}
		}
		if val == "{" || val == "}" {
			needsQuote = true
		}
	}
	if !needsQuote {
		return val
	}
	if strings.Contains(val, "\"") && !strings.Contains(val, "`") && preferredQuote != "\"" {
		return "`" + val + "`"
	}
	escaped := strings.ReplaceAll(val, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `"`, `\"`)
	return `"` + escaped + `"`
}
