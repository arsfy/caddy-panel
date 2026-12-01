import { useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react"
import type { HeaderOp, ReverseProxyView, RouteEntryView } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input, Textarea } from "@/components/ui/input"
import { Badge, Switch } from "@/components/ui/primitives"

const KIND_LABELS: Record<RouteEntryView["kind"], string> = {
  handle: "handle Route Block",
  handle_path: "handle_path Strip-Prefix Route",
  matcher: "@Named Matcher",
  reverse_proxy: "reverse_proxy Reverse Proxy",
  import: "import Snippet",
  file_server: "file_server Static Files",
  try_files: "try_files Fallback (SPA)",
  rewrite: "rewrite URI",
  redir: "redir Redirect",
  header: "header Response Headers",
  respond: "respond Inline Response",
  metrics: "metrics Endpoint",
  raw: "Custom / Plugin Directive",
}

function createDefaultEntry(kind: RouteEntryView["kind"]): RouteEntryView {
  switch (kind) {
    case "handle":
      return {
        kind: "handle",
        matcher: "/api/*",
        children: [{ kind: "import", importName: "bt_proxy", importArgs: ["127.0.0.1:8080"] }],
      }
    case "handle_path":
      return {
        kind: "handle_path",
        matcher: "/sub/*",
        children: [{ kind: "reverse_proxy", proxy: { upstreams: ["127.0.0.1:8080"] } }],
      }
    case "matcher":
      return {
        kind: "matcher",
        matcherDef: { name: "@custom", type: "path", args: ["/v1/*"] },
      }
    case "reverse_proxy":
      return {
        kind: "reverse_proxy",
        proxy: {
          upstreams: ["127.0.0.1:8080"],
          imports: [{ name: "bt_proxy_headers" }],
        },
      }
    case "import":
      return { kind: "import", importName: "fs", importArgs: [] }
    case "file_server":
      return { kind: "file_server", fileServer: { index: ["index.html"], browse: false } }
    case "try_files":
      return { kind: "try_files", tryFiles: ["{path}", "/index.html"] }
    case "rewrite":
      return { kind: "rewrite", matcher: "*", rewriteTo: "/index.html" }
    case "redir":
      return { kind: "redir", redirTo: "https://example.com", redirCode: "302" }
    case "header":
      return {
        kind: "header",
        header: {
          isBlock: true,
          ops: [{ op: "set", field: "Access-Control-Allow-Origin", value: "*" }],
        },
      }
    case "respond":
      return { kind: "respond", respond: { body: "OK", status: "200" } }
    case "metrics":
      return { kind: "metrics" }
    default:
      return { kind: "raw", rawName: "custom_directive", rawText: "custom_directive arg1" }
  }
}

export function RouteTreeEditor({
  entries,
  onChange,
  depth = 0,
}: {
  entries: RouteEntryView[]
  onChange: (next: RouteEntryView[]) => void
  depth?: number
}) {
  const [newKind, setNewKind] = useState<RouteEntryView["kind"]>("handle")

  const updateAt = (idx: number, nextItem: RouteEntryView) => {
    const next = [...entries]
    next[idx] = nextItem
    onChange(next)
  }

  const removeAt = (idx: number) => {
    onChange(entries.filter((_, i) => i !== idx))
  }

  const moveAt = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= entries.length) return
    const next = [...entries]
    const [item] = next.splice(idx, 1)
    next.splice(target, 0, item)
    onChange(next)
  }

  return (
    <div className="space-y-2">
      {entries.map((entry, idx) => (
        <RouteNodeItem
          key={entry.id || `new-${depth}-${idx}`}
          entry={entry}
          index={idx}
          total={entries.length}
          depth={depth}
          onChange={(updated) => updateAt(idx, updated)}
          onDelete={() => removeAt(idx)}
          onMoveUp={() => moveAt(idx, -1)}
          onMoveDown={() => moveAt(idx, 1)}
        />
      ))}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <select
          value={newKind}
          onChange={(e) => setNewKind(e.target.value as RouteEntryView["kind"])}
          className="h-7 rounded border border-zinc-800 bg-zinc-950 px-2 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
        >
          {Object.entries(KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              + {label}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onChange([...entries, createDefaultEntry(newKind)])}
        >
          <Plus className="h-3.5 w-3.5" />
          Add Route / Directive
        </Button>
      </div>
    </div>
  )
}

function summarizeEntry(e: RouteEntryView): string {
  switch (e.kind) {
    case "handle":
    case "handle_path":
      return e.matcher ? `${e.matcher} (${e.children?.length || 0} items)` : `Fallback (${e.children?.length || 0} items)`
    case "matcher":
      return `${e.matcherDef?.name || "@matcher"} ${e.matcherDef?.type || ""} ${(e.matcherDef?.args || []).join(" ")}`
    case "reverse_proxy":
      return `${e.matcher ? e.matcher + " -> " : ""}${(e.proxy?.upstreams || []).join(", ")}`
    case "import":
      return `${e.importName || ""} ${(e.importArgs || []).join(" ")}`.trim()
    case "redir":
      return `${e.matcher ? e.matcher + " -> " : ""}${e.redirTo || ""} ${e.redirCode || ""}`.trim()
    case "rewrite":
      return `${e.matcher || "*"} -> ${e.rewriteTo || ""}`
    case "try_files":
      return (e.tryFiles || []).join(" ")
    case "header":
      return `${e.matcher ? e.matcher + " " : ""}(${e.header?.ops?.length || 0} header rules)`
    case "file_server":
      return e.fileServer?.index?.length ? `index: ${e.fileServer.index.join(" ")}` : "Default file server"
    case "respond":
      return `${e.matcher ? e.matcher + " " : ""}${e.respond?.status || ""} ${e.respond?.body || ""}`.trim()
    case "metrics":
      return e.matcher || "/metrics"
    default:
      return e.rawText || e.rawName || ""
  }
}

function RouteNodeItem({
  entry,
  index,
  total,
  depth,
  onChange,
  onDelete,
  onMoveUp,
  onMoveDown,
}: {
  entry: RouteEntryView
  index: number
  total: number
  depth: number
  onChange: (next: RouteEntryView) => void
  onDelete: () => void
  onMoveUp: () => void
  onMoveDown: () => void
}) {
  const [expanded, setExpanded] = useState(depth < 2)

  return (
    <div className="rounded-md border border-zinc-800/90 bg-zinc-950/60">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-900 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          )}
          <Badge variant={entry.kind === "handle" || entry.kind === "handle_path" ? "emerald" : "zinc"}>
            {entry.kind}
          </Badge>
          <span className="truncate font-mono text-xs text-zinc-300">
            {summarizeEntry(entry)}
          </span>
        </button>

        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === 0}
            onClick={onMoveUp}
            title="Move up"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === total - 1}
            onClick={onMoveDown}
            title="Move down"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDelete}
            className="text-zinc-500 hover:text-red-400"
            title="Delete"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 p-3">
          {(entry.kind === "handle" || entry.kind === "handle_path") && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Route Block Type</label>
                  <select
                    value={entry.kind}
                    onChange={(e) =>
                      onChange({ ...entry, kind: e.target.value as "handle" | "handle_path" })
                    }
                    className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                  >
                    <option value="handle">handle (preserve path prefix)</option>
                    <option value="handle_path">handle_path (strip matched prefix)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Path or Named Matcher (leave blank for fallback handle)
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="e.g. /api/* or @hls or leave blank"
                    value={entry.matcher || ""}
                    onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                  />
                </div>
              </div>
              <div className="border-l-2 border-zinc-800 pl-3">
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                  Child Routes & Directives (evaluated in order)
                </div>
                <RouteTreeEditor
                  entries={entry.children || []}
                  onChange={(children) => onChange({ ...entry, children })}
                  depth={depth + 1}
                />
              </div>
            </>
          )}

          {entry.kind === "matcher" && entry.matcherDef && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Matcher Name (starts with @)</label>
                <Input
                  className="font-mono"
                  value={entry.matcherDef.name}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      matcherDef: { ...entry.matcherDef!, name: e.target.value },
                    })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Matcher Type</label>
                <select
                  value={entry.matcherDef.type}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      matcherDef: { ...entry.matcherDef!, type: e.target.value },
                    })
                  }
                  className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                >
                  <option value="path">path (path patterns)</option>
                  <option value="path_regexp">path_regexp (regular expression)</option>
                  <option value="method">method (HTTP methods)</option>
                  <option value="header">header (request header)</option>
                  <option value="expression">expression (CEL expression)</option>
                  <option value="not">not (negated match)</option>
                  <option value="block">Multi-condition block (raw)</option>
                </select>
              </div>
              {entry.matcherDef.type === "block" ? (
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[11px] text-zinc-400">Raw Matcher Block</label>
                  <Textarea
                    className="font-mono"
                    value={entry.matcherDef.rawBlock || ""}
                    onChange={(e) =>
                      onChange({
                        ...entry,
                        matcherDef: { ...entry.matcherDef!, rawBlock: e.target.value },
                      })
                    }
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Arguments (space-separated)
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="e.g. /api/downloads /api/get"
                    value={(entry.matcherDef.args || []).join(" ")}
                    onChange={(e) =>
                      onChange({
                        ...entry,
                        matcherDef: {
                          ...entry.matcherDef!,
                          args: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                        },
                      })
                    }
                  />
                </div>
              )}
            </div>
          )}

          {entry.kind === "reverse_proxy" && (
            <ReverseProxyFields
              matcher={entry.matcher || ""}
              proxy={entry.proxy || { upstreams: ["127.0.0.1:8080"] }}
              onChange={(matcher, proxy) => onChange({ ...entry, matcher, proxy })}
            />
          )}

          {entry.kind === "import" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Shared Snippet Name</label>
                <Input
                  className="font-mono"
                  placeholder="e.g. bt_proxy / fs / deny_sensitive / metrics_guard"
                  value={entry.importName || ""}
                  onChange={(e) => onChange({ ...entry, importName: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Snippet Arguments (space-separated, e.g. 127.0.0.1:8080)
                </label>
                <Input
                  className="font-mono"
                  placeholder="e.g. 127.0.0.1:8080"
                  value={(entry.importArgs || []).join(" ")}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      importArgs: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                    })
                  }
                />
              </div>
            </div>
          )}

          {entry.kind === "file_server" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Default Index Files (index, space-separated)
                </label>
                <Input
                  className="font-mono"
                  placeholder="index.html index.htm"
                  value={(entry.fileServer?.index || []).join(" ")}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      fileServer: {
                        ...entry.fileServer,
                        index: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                      },
                    })
                  }
                />
              </div>
              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <Switch
                    checked={Boolean(entry.fileServer?.browse)}
                    onCheckedChange={(browse) =>
                      onChange({
                        ...entry,
                        fileServer: { ...entry.fileServer, browse },
                      })
                    }
                  />
                  Enable directory listing (browse)
                </label>
              </div>
            </div>
          )}

          {entry.kind === "try_files" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                SPA Fallback Paths (space-separated)
              </label>
              <Input
                className="font-mono"
                placeholder="{path} /index.html"
                value={(entry.tryFiles || []).join(" ")}
                onChange={(e) =>
                  onChange({
                    ...entry,
                    tryFiles: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                  })
                }
              />
            </div>
          )}

          {entry.kind === "rewrite" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Matcher</label>
                <Input
                  className="font-mono"
                  value={entry.matcher || "*"}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Rewrite Target Path</label>
                <Input
                  className="font-mono"
                  value={entry.rewriteTo || ""}
                  onChange={(e) => onChange({ ...entry, rewriteTo: e.target.value })}
                />
              </div>
            </div>
          )}

          {entry.kind === "redir" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Matcher (optional)</label>
                <Input
                  className="font-mono"
                  placeholder="Leave blank to match all"
                  value={entry.matcher || ""}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Target URL</label>
                <Input
                  className="font-mono"
                  placeholder="https://board.noy.asia"
                  value={entry.redirTo || ""}
                  onChange={(e) => onChange({ ...entry, redirTo: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Status Code</label>
                <Input
                  className="font-mono"
                  placeholder="302 / 301 / permanent"
                  value={entry.redirCode || ""}
                  onChange={(e) => onChange({ ...entry, redirCode: e.target.value })}
                />
              </div>
            </div>
          )}

          {entry.kind === "header" && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Matcher (optional, e.g. @mp4_get)
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="Leave blank or enter @matcher"
                    value={entry.matcher || ""}
                    onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                  />
                </div>
              </div>
              <HeaderOpsEditor
                label="Response Header Rules (header)"
                ops={entry.header?.ops || []}
                onChange={(ops) =>
                  onChange({
                    ...entry,
                    header: {
                      isBlock: (entry.header?.isBlock ?? ops.length > 1) || ops.length > 1,
                      ops,
                    },
                  })
                }
              />
            </div>
          )}

          {entry.kind === "respond" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Matcher (optional)</label>
                <Input
                  className="font-mono"
                  placeholder="e.g. @metrics_denied"
                  value={entry.matcher || ""}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Response Body (optional)</label>
                <Input
                  className="font-mono"
                  placeholder={`e.g. {"status": "ok"}`}
                  value={entry.respond?.body || ""}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      respond: { ...entry.respond, body: e.target.value },
                    })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">HTTP Status Code</label>
                <Input
                  className="font-mono"
                  placeholder="200 / 403 / 404"
                  value={entry.respond?.status || ""}
                  onChange={(e) =>
                    onChange({
                      ...entry,
                      respond: { ...entry.respond, status: e.target.value },
                    })
                  }
                />
              </div>
            </div>
          )}

          {entry.kind === "metrics" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Metrics Path Matcher (optional; leave blank inside handle /metrics*)
              </label>
              <Input
                className="font-mono"
                placeholder="Leave blank or /metrics"
                value={entry.matcher || ""}
                onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
              />
            </div>
          )}

          {entry.kind === "raw" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Raw Directive (preserves exact plugin directive syntax)
              </label>
              <Textarea
                className="font-mono"
                value={entry.rawText || ""}
                onChange={(e) => onChange({ ...entry, rawText: e.target.value })}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ReverseProxyFields({
  matcher,
  proxy,
  onChange,
}: {
  matcher: string
  proxy: ReverseProxyView
  onChange: (matcher: string, proxy: ReverseProxyView) => void
}) {
  const hostOpIdx = (proxy.headersUp || []).findIndex(
    (h) => h.op === "set" && h.field.toLowerCase() === "host"
  )
  const hostValue = hostOpIdx >= 0 ? proxy.headersUp![hostOpIdx].value || "" : ""

  const setHostValue = (val: string) => {
    const cur = [...(proxy.headersUp || [])]
    if (!val.trim()) {
      if (hostOpIdx >= 0) cur.splice(hostOpIdx, 1)
    } else if (hostOpIdx >= 0) {
      cur[hostOpIdx] = { ...cur[hostOpIdx], value: val }
    } else {
      cur.push({ op: "set", field: "Host", value: val })
    }
    onChange(matcher, { ...proxy, headersUp: cur })
  }

  const updateTransport = (patch: Partial<NonNullable<ReverseProxyView["transport"]>>) => {
    const nextTr = { ...(proxy.transport || {}), ...patch }
    onChange(matcher, { ...proxy, transport: nextTr })
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-[11px] text-zinc-400">
            Upstream Addresses (space-separated)
          </label>
          <Input
            className="font-mono"
            placeholder="127.0.0.1:8080 or https://arsfy.bearblog.dev"
            value={(proxy.upstreams || []).join(" ")}
            onChange={(e) =>
              onChange(matcher, {
                ...proxy,
                upstreams: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
              })
            }
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            Stream Flush Interval (flush_interval)
          </label>
          <Input
            className="font-mono"
            placeholder="e.g. -1 (flush immediately)"
            value={proxy.flushInterval || ""}
            onChange={(e) => onChange(matcher, { ...proxy, flushInterval: e.target.value })}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            Upstream Host Header (header_up Host)
          </label>
          <Input
            className="font-mono"
            placeholder="{upstream_hostport} or custom domain"
            value={hostValue}
            onChange={(e) => setHostValue(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            TLS SNI Server Name (tls_server_name)
          </label>
          <Input
            className="font-mono"
            placeholder="e.g. arsfy.bearblog.dev"
            value={proxy.transport?.tlsServerName || ""}
            onChange={(e) => updateTransport({ tlsServerName: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            Imported Snippets (e.g. bt_proxy_headers)
          </label>
          <Input
            className="font-mono"
            placeholder="Leave blank or enter bt_proxy_headers"
            value={(proxy.imports || []).map((i) => i.name).join(" ")}
            onChange={(e) => {
              const names = e.target.value.trim() ? e.target.value.trim().split(/\s+/) : []
              const existing = proxy.imports || []
              onChange(matcher, {
                ...proxy,
                imports: names.map((name, idx) => ({
                  id: existing[idx]?.id,
                  name,
                })),
              })
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">Connect Timeout (dial_timeout)</label>
          <Input
            className="font-mono"
            placeholder="e.g. 60s / 10m / 6000s"
            value={proxy.transport?.dialTimeout || ""}
            onChange={(e) => updateTransport({ dialTimeout: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">Read Timeout (read_timeout)</label>
          <Input
            className="font-mono"
            placeholder="e.g. 300s / 15m"
            value={proxy.transport?.readTimeout || ""}
            onChange={(e) => updateTransport({ readTimeout: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">Write Timeout (write_timeout)</label>
          <Input
            className="font-mono"
            placeholder="e.g. 300s / 15m"
            value={proxy.transport?.writeTimeout || ""}
            onChange={(e) => updateTransport({ writeTimeout: e.target.value })}
          />
        </div>
      </div>

      <HeaderOpsEditor
        label="Upstream Request Headers (header_up)"
        ops={proxy.headersUp || []}
        onChange={(headersUp) => onChange(matcher, { ...proxy, headersUp })}
      />

      <HeaderOpsEditor
        label="Downstream Response Headers (header_down)"
        ops={proxy.headersDown || []}
        onChange={(headersDown) => onChange(matcher, { ...proxy, headersDown })}
      />
    </div>
  )
}

function HeaderOpsEditor({
  label,
  ops,
  onChange,
}: {
  label: string
  ops: HeaderOp[]
  onChange: (ops: HeaderOp[]) => void
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-zinc-400">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange([...ops, { op: "set", field: "X-Custom", value: "" }])}
        >
          <Plus className="h-3 w-3" /> Add Header Rule
        </Button>
      </div>
      {ops.map((item, idx) => (
        <div key={item.id || idx} className="grid grid-cols-[90px_1fr_1fr_28px] gap-1.5">
          <select
            value={item.op}
            onChange={(e) => {
              const next = [...ops]
              next[idx] = { ...item, op: e.target.value as HeaderOp["op"] }
              onChange(next)
            }}
            className="h-7 rounded border border-zinc-800 bg-zinc-950 px-1.5 text-[11px] text-zinc-200"
          >
            <option value="set">Set</option>
            <option value="add">Add (+)</option>
            <option value="delete">Delete (-)</option>
          </select>
          <Input
            className="h-7 font-mono text-[11px]"
            placeholder="Header name"
            value={item.field}
            onChange={(e) => {
              const next = [...ops]
              next[idx] = { ...item, field: e.target.value }
              onChange(next)
            }}
          />
          <Input
            className="h-7 font-mono text-[11px]"
            placeholder={item.op === "delete" ? "No value required" : "Header value"}
            disabled={item.op === "delete"}
            value={item.op === "delete" ? "" : item.value || ""}
            onChange={(e) => {
              const next = [...ops]
              next[idx] = { ...item, value: e.target.value }
              onChange(next)
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onChange(ops.filter((_, i) => i !== idx))}
          >
            <Trash2 className="h-3 w-3 text-zinc-500 hover:text-red-400" />
          </Button>
        </div>
      ))}
    </div>
  )
}
