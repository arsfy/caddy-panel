package schema

import "embed"

// FS embeds all .gcorm schema files for runtime dbpush synchronization.
//
//go:embed *.gcorm
var FS embed.FS
