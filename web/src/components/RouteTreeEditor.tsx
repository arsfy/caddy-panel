import { useState } from "react"
import * as DropdownMenu from "@radix-ui/react-dropdown-menu"
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  AtSign,
  BarChart3,
  ChevronRight,
  Code2,
  CornerDownRight,
  FileText,
  FolderTree,
  Heading,
  Layers,
  MessageSquare,
  Network,
  PackageOpen,
  Plus,
  Redo2,
  Route,
  Trash2,
  type LucideIcon,
} from "lucide-react"
import type { HeaderOp, ReverseProxyView, RouteEntryView } from "@/lib/types"
import { cn, splitWords } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Field, Input, Select, Textarea } from "@/components/ui/input"
import { Switch } from "@/components/ui/primitives"

type Kind = RouteEntryView["kind"]

const KIND_META: Record<Kind, { label: string; desc: string; icon: LucideIcon; tone: string }> = {
  handle: { label: "handle", desc: "Route block (keeps path prefix)", icon: Route, tone: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25" },
  handle_path: { label: "handle_path", desc: "Route block (strips matched prefix)", icon: FolderTree, tone: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25" },
  matcher: { label: "@matcher", desc: "Named request matcher", icon: AtSign, tone: "text-violet-300 bg-violet-500/10 border-violet-500/25" },
  reverse_proxy: { label: "reverse_proxy", desc: "Proxy to upstream(s)", icon: Network, tone: "text-sky-300 bg-sky-500/10 border-sky-500/25" },
  import: { label: "import", desc: "Import a shared snippet", icon: PackageOpen, tone: "text-amber-300 bg-amber-500/10 border-amber-500/25" },
  file_server: { label: "file_server", desc: "Serve static files", icon: FileText, tone: "text-sky-300 bg-sky-500/10 border-sky-500/25" },
  try_files: { label: "try_files", desc: "Fallback paths (SPA)", icon: Layers, tone: "text-sky-300 bg-sky-500/10 border-sky-500/25" },
  rewrite: { label: "rewrite", desc: "Internal URI rewrite", icon: ArrowRightLeft, tone: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  redir: { label: "redir", desc: "HTTP redirect", icon: Redo2, tone: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  header: { label: "header", desc: "Response header rules", icon: Heading, tone: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  respond: { label: "respond", desc: "Inline static response", icon: MessageSquare, tone: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  metrics: { label: "metrics", desc: "Prometheus metrics endpoint", icon: BarChart3, tone: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  raw: { label: "raw", desc: "Custom / plugin directive", icon: Code2, tone: "text-zinc-400 bg-zinc-900 border-zinc-700 border-dashed" },
}

const KIND_GROUPS: { label: string; kinds: Kind[] }[] = [
  { label: "Routing", kinds: ["handle", "handle_path", "matcher"] },
  { label: "Handlers", kinds: ["reverse_proxy", "file_server", "try_files", "respond", "redir", "rewrite", "metrics"] },
  { label: "Modifiers & Other", kinds: ["header", "import", "raw"] },
]

function createDefaultEntry(kind: Kind): RouteEntryView {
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
      return { kind: "matcher", matcherDef: { name: "@custom", type: "path", args: ["/v1/*"] } }
    case "reverse_proxy":
      return {
        kind: "reverse_proxy",
        proxy: { upstreams: ["127.0.0.1:8080"], imports: [{ name: "bt_proxy_headers" }] },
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
        header: { isBlock: true, ops: [{ op: "set", field: "Access-Control-Allow-Origin", value: "*" }] },
      }
    case "respond":
      return { kind: "respond", respond: { body: "OK", status: "200" } }
    case "metrics":
      return { kind: "metrics" }
    default:
      return { kind: "raw", rawName: "custom_directive", rawText: "custom_directive arg1" }
  }
}

function AddEntryMenu({ onAdd, compact }: { onAdd: (k: Kind) => void; compact?: boolean }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant={compact ? "ghost" : "outline"} size="xs" className={cn(compact && "text-zinc-500")}>
          <Plus /> {compact ? "Add child" : "Add route / directive"}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          className="z-50 w-64 rounded-md border border-zinc-800 bg-zinc-950 p-1 shadow-[0_16px_40px_-8px_rgb(0_0_0/0.8)] data-[state=open]:animate-slide-up"
        >
          {KIND_GROUPS.map((g, gi) => (
            <div key={g.label}>
              {gi > 0 && <DropdownMenu.Separator className="my-1 h-px bg-zinc-800" />}
              <DropdownMenu.Label className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                {g.label}
              </DropdownMenu.Label>
              {g.kinds.map((k) => {
                const m = KIND_META[k]
                const Icon = m.icon
                return (
                  <DropdownMenu.Item
                    key={k}
                    onSelect={() => onAdd(k)}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs outline-none data-[highlighted]:bg-zinc-800/80"
                  >
                    <Icon className="h-3.5 w-3.5 text-zinc-500" />
                    <span className="font-mono text-[11px] text-zinc-100">{m.label}</span>
                    <span className="ml-auto truncate text-[10.5px] text-zinc-500">{m.desc}</span>
                  </DropdownMenu.Item>
                )
              })}
            </div>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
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
  const updateAt = (idx: number, nextItem: RouteEntryView) => {
    const next = [...entries]
    next[idx] = nextItem
    onChange(next)
  }

  const removeAt = (idx: number) => onChange(entries.filter((_, i) => i !== idx))

  const moveAt = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= entries.length) return
    const next = [...entries]
    const [item] = next.splice(idx, 1)
    next.splice(target, 0, item)
    onChange(next)
  }

  return (
    <div className={cn(depth === 0 ? "space-y-1" : "space-y-1")}>
      {entries.length === 0 && (
        <div className="rounded border border-dashed border-zinc-800 px-3 py-2 text-[11px] text-zinc-600">
          No directives {depth > 0 ? "in this block" : "yet"}.
        </div>
      )}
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
      <div className="pt-0.5">
        <AddEntryMenu compact={depth > 0} onAdd={(k) => onChange([...entries, createDefaultEntry(k)])} />
      </div>
    </div>
  )
}

function summarizeEntry(e: RouteEntryView): string {
  switch (e.kind) {
    case "handle":
    case "handle_path":
      return e.matcher || "(fallback)"
    case "matcher":
      return `${e.matcherDef?.name || "@matcher"} ${e.matcherDef?.type || ""} ${(e.matcherDef?.args || []).join(" ")}`
    case "reverse_proxy":
      return `${e.matcher ? e.matcher + " → " : ""}${(e.proxy?.upstreams || []).join(", ")}`
    case "import":
      return `${e.importName || ""} ${(e.importArgs || []).join(" ")}`.trim()
    case "redir":
      return `${e.matcher ? e.matcher + " → " : ""}${e.redirTo || ""} ${e.redirCode || ""}`.trim()
    case "rewrite":
      return `${e.matcher || "*"} → ${e.rewriteTo || ""}`
    case "try_files":
      return (e.tryFiles || []).join(" ")
    case "header":
      return `${e.matcher ? e.matcher + " " : ""}${(e.header?.ops || []).map((o) => (o.op === "delete" ? "-" : o.op === "add" ? "+" : "") + o.field).join(", ")}`
    case "file_server":
      return `${e.fileServer?.index?.length ? `index ${e.fileServer.index.join(" ")}` : "default"}${e.fileServer?.browse ? " · browse" : ""}`
    case "respond":
      return `${e.matcher ? e.matcher + " " : ""}${e.respond?.status || ""} ${e.respond?.body || ""}`.trim()
    case "metrics":
      return e.matcher || "/metrics"
    default:
      return e.rawText?.split("\n")[0] || e.rawName || ""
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
  const isBlock = entry.kind === "handle" || entry.kind === "handle_path"
  const [expanded, setExpanded] = useState(isBlock ? depth < 2 : false)
  const meta = KIND_META[entry.kind] || KIND_META.raw
  const Icon = meta.icon

  return (
    <div
      className={cn(
        "group/node overflow-hidden rounded-md border bg-zinc-950 transition-colors",
        expanded ? "border-zinc-700/80" : "border-zinc-800/90 hover:border-zinc-700"
      )}
    >
      <div
        className={cn(
          "flex h-8 items-center gap-1.5 pl-1.5 pr-1",
          expanded && "border-b border-zinc-800 bg-zinc-900/50"
        )}
      >
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
          aria-expanded={expanded}
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-150",
              expanded && "rotate-90"
            )}
          />
          <span
            className={cn(
              "inline-flex h-5 shrink-0 items-center gap-1 rounded border px-1.5 font-mono text-[10.5px] font-medium",
              meta.tone
            )}
          >
            <Icon className="h-3 w-3" />
            {meta.label}
          </span>
          <span className="truncate font-mono text-[11.5px] text-zinc-300">{summarizeEntry(entry)}</span>
          {isBlock && (
            <span className="shrink-0 text-[10.5px] text-zinc-600 tabular">
              {entry.children?.length || 0} item{(entry.children?.length || 0) === 1 ? "" : "s"}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5 opacity-40 transition-opacity group-hover/node:opacity-100 focus-within:opacity-100">
          <Button type="button" variant="ghost" size="icon-xs" disabled={index === 0} onClick={onMoveUp} title="Move up">
            <ArrowUp />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" disabled={index === total - 1} onClick={onMoveDown} title="Move down">
            <ArrowDown />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" onClick={onDelete} className="hover:bg-red-500/10 hover:text-red-400" title="Delete">
            <Trash2 />
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 p-3 animate-fade-in">
          {isBlock && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[200px_1fr]">
                <Field label="Block type">
                  <Select
                    value={entry.kind}
                    onChange={(e) => onChange({ ...entry, kind: e.target.value as "handle" | "handle_path" })}
                    className="font-mono"
                  >
                    <option value="handle">handle (keep prefix)</option>
                    <option value="handle_path">handle_path (strip prefix)</option>
                  </Select>
                </Field>
                <Field label="Path or named matcher" hint="Leave blank for a fallback handle">
                  <Input
                    className="font-mono"
                    placeholder="/api/*  or  @hls"
                    value={entry.matcher || ""}
                    onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                  />
                </Field>
              </div>
              <div className="relative ml-1.5 border-l border-dashed border-zinc-700/80 pl-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
                  <CornerDownRight className="h-3 w-3" /> Children · evaluated in order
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
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <Field label="Name" hint="Starts with @">
                <Input
                  className="font-mono"
                  value={entry.matcherDef.name}
                  onChange={(e) => onChange({ ...entry, matcherDef: { ...entry.matcherDef!, name: e.target.value } })}
                />
              </Field>
              <Field label="Type">
                <Select
                  value={entry.matcherDef.type}
                  onChange={(e) => onChange({ ...entry, matcherDef: { ...entry.matcherDef!, type: e.target.value } })}
                >
                  <option value="path">path — path patterns</option>
                  <option value="path_regexp">path_regexp — regex</option>
                  <option value="method">method — HTTP methods</option>
                  <option value="header">header — request header</option>
                  <option value="expression">expression — CEL</option>
                  <option value="not">not — negated match</option>
                  <option value="block">block — multi-condition (raw)</option>
                </Select>
              </Field>
              {entry.matcherDef.type === "block" ? (
                <Field label="Raw matcher block" className="sm:col-span-3">
                  <Textarea
                    className="font-mono"
                    value={entry.matcherDef.rawBlock || ""}
                    onChange={(e) => onChange({ ...entry, matcherDef: { ...entry.matcherDef!, rawBlock: e.target.value } })}
                  />
                </Field>
              ) : (
                <Field label="Arguments" hint="Space-separated">
                  <Input
                    className="font-mono"
                    placeholder="/api/downloads /api/get"
                    value={(entry.matcherDef.args || []).join(" ")}
                    onChange={(e) => onChange({ ...entry, matcherDef: { ...entry.matcherDef!, args: splitWords(e.target.value) } })}
                  />
                </Field>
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
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Field label="Snippet name">
                <Input
                  className="font-mono"
                  placeholder="bt_proxy / fs / deny_sensitive"
                  value={entry.importName || ""}
                  onChange={(e) => onChange({ ...entry, importName: e.target.value })}
                />
              </Field>
              <Field label="Arguments" hint="Space-separated, e.g. 127.0.0.1:8080">
                <Input
                  className="font-mono"
                  placeholder="127.0.0.1:8080"
                  value={(entry.importArgs || []).join(" ")}
                  onChange={(e) => onChange({ ...entry, importArgs: splitWords(e.target.value) })}
                />
              </Field>
            </div>
          )}

          {entry.kind === "file_server" && (
            <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-[1fr_auto]">
              <Field label="Index files" code="index">
                <Input
                  className="font-mono"
                  placeholder="index.html index.htm"
                  value={(entry.fileServer?.index || []).join(" ")}
                  onChange={(e) => onChange({ ...entry, fileServer: { ...entry.fileServer, index: splitWords(e.target.value) } })}
                />
              </Field>
              <label className="flex h-7 items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                <Switch
                  checked={Boolean(entry.fileServer?.browse)}
                  onCheckedChange={(browse) => onChange({ ...entry, fileServer: { ...entry.fileServer, browse } })}
                />
                Directory listing <code className="text-[10px] text-zinc-500">browse</code>
              </label>
            </div>
          )}

          {entry.kind === "try_files" && (
            <Field label="Fallback paths" hint="Space-separated">
              <Input
                className="font-mono"
                placeholder="{path} /index.html"
                value={(entry.tryFiles || []).join(" ")}
                onChange={(e) => onChange({ ...entry, tryFiles: splitWords(e.target.value) })}
              />
            </Field>
          )}

          {entry.kind === "rewrite" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Field label="Matcher">
                <Input className="font-mono" value={entry.matcher || "*"} onChange={(e) => onChange({ ...entry, matcher: e.target.value })} />
              </Field>
              <Field label="Rewrite to">
                <Input className="font-mono" value={entry.rewriteTo || ""} onChange={(e) => onChange({ ...entry, rewriteTo: e.target.value })} />
              </Field>
            </div>
          )}

          {entry.kind === "redir" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_2fr_140px]">
              <Field label="Matcher" hint="Optional">
                <Input className="font-mono" placeholder="(all)" value={entry.matcher || ""} onChange={(e) => onChange({ ...entry, matcher: e.target.value })} />
              </Field>
              <Field label="Target URL">
                <Input className="font-mono" placeholder="https://board.noy.asia" value={entry.redirTo || ""} onChange={(e) => onChange({ ...entry, redirTo: e.target.value })} />
              </Field>
              <Field label="Status">
                <Input className="font-mono" placeholder="302 / 301 / permanent" value={entry.redirCode || ""} onChange={(e) => onChange({ ...entry, redirCode: e.target.value })} />
              </Field>
            </div>
          )}

          {entry.kind === "header" && (
            <div className="space-y-2.5">
              <Field label="Matcher" hint="Optional, e.g. @mp4_get" className="sm:max-w-xs">
                <Input className="font-mono" placeholder="(all)" value={entry.matcher || ""} onChange={(e) => onChange({ ...entry, matcher: e.target.value })} />
              </Field>
              <HeaderOpsEditor
                label="Response header rules"
                code="header"
                ops={entry.header?.ops || []}
                onChange={(ops) =>
                  onChange({
                    ...entry,
                    header: { isBlock: (entry.header?.isBlock ?? ops.length > 1) || ops.length > 1, ops },
                  })
                }
              />
            </div>
          )}

          {entry.kind === "respond" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_2fr_120px]">
              <Field label="Matcher" hint="Optional">
                <Input className="font-mono" placeholder="@metrics_denied" value={entry.matcher || ""} onChange={(e) => onChange({ ...entry, matcher: e.target.value })} />
              </Field>
              <Field label="Body" hint="Optional">
                <Input
                  className="font-mono"
                  placeholder={`{"status": "ok"}`}
                  value={entry.respond?.body || ""}
                  onChange={(e) => onChange({ ...entry, respond: { ...entry.respond, body: e.target.value } })}
                />
              </Field>
              <Field label="Status">
                <Input
                  className="font-mono"
                  placeholder="200"
                  value={entry.respond?.status || ""}
                  onChange={(e) => onChange({ ...entry, respond: { ...entry.respond, status: e.target.value } })}
                />
              </Field>
            </div>
          )}

          {entry.kind === "metrics" && (
            <Field label="Path matcher" hint="Optional; leave blank inside handle /metrics*" className="sm:max-w-sm">
              <Input className="font-mono" placeholder="/metrics" value={entry.matcher || ""} onChange={(e) => onChange({ ...entry, matcher: e.target.value })} />
            </Field>
          )}

          {entry.kind === "raw" && (
            <Field label="Raw directive" hint="Exact plugin directive syntax is preserved">
              <Textarea
                className="min-h-[88px] font-mono"
                spellCheck={false}
                value={entry.rawText || ""}
                onChange={(e) => onChange({ ...entry, rawText: e.target.value })}
              />
            </Field>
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
  const hostOpIdx = (proxy.headersUp || []).findIndex((h) => h.op === "set" && h.field.toLowerCase() === "host")
  const hostValue = hostOpIdx >= 0 ? proxy.headersUp![hostOpIdx].value || "" : ""
  const [advanced, setAdvanced] = useState(
    Boolean(
      proxy.transport?.dialTimeout ||
        proxy.transport?.readTimeout ||
        proxy.transport?.writeTimeout ||
        (proxy.headersUp?.length ?? 0) > 0 ||
        (proxy.headersDown?.length ?? 0) > 0
    )
  )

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
    onChange(matcher, { ...proxy, transport: { ...(proxy.transport || {}), ...patch } })
  }

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[2fr_1fr]">
        <Field label="Upstreams" hint="Space-separated">
          <Input
            className="font-mono"
            placeholder="127.0.0.1:8080  https://arsfy.bearblog.dev"
            value={(proxy.upstreams || []).join(" ")}
            onChange={(e) => onChange(matcher, { ...proxy, upstreams: splitWords(e.target.value) })}
          />
        </Field>
        <Field label="Imported snippets">
          <Input
            className="font-mono"
            placeholder="bt_proxy_headers"
            value={(proxy.imports || []).map((i) => i.name).join(" ")}
            onChange={(e) => {
              const names = splitWords(e.target.value)
              const existing = proxy.imports || []
              onChange(matcher, {
                ...proxy,
                imports: names.map((name, idx) => ({ id: existing[idx]?.id, name })),
              })
            }}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <Field label="Upstream Host" code="header_up Host">
          <Input className="font-mono" placeholder="{upstream_hostport}" value={hostValue} onChange={(e) => setHostValue(e.target.value)} />
        </Field>
        <Field label="TLS SNI" code="tls_server_name">
          <Input
            className="font-mono"
            placeholder="arsfy.bearblog.dev"
            value={proxy.transport?.tlsServerName || ""}
            onChange={(e) => updateTransport({ tlsServerName: e.target.value })}
          />
        </Field>
        <Field label="Flush interval" code="flush_interval">
          <Input
            className="font-mono"
            placeholder="-1 (immediate)"
            value={proxy.flushInterval || ""}
            onChange={(e) => onChange(matcher, { ...proxy, flushInterval: e.target.value })}
          />
        </Field>
      </div>

      <button
        type="button"
        onClick={() => setAdvanced(!advanced)}
        className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-200 cursor-pointer"
      >
        <ChevronRight className={cn("h-3 w-3 transition-transform", advanced && "rotate-90")} />
        Timeouts & header rules
      </button>

      {advanced && (
        <div className="space-y-3 rounded-md border border-zinc-800/80 bg-zinc-900/30 p-2.5 animate-fade-in">
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="Dial" code="dial_timeout">
              <Input className="font-mono" placeholder="60s" value={proxy.transport?.dialTimeout || ""} onChange={(e) => updateTransport({ dialTimeout: e.target.value })} />
            </Field>
            <Field label="Read" code="read_timeout">
              <Input className="font-mono" placeholder="300s" value={proxy.transport?.readTimeout || ""} onChange={(e) => updateTransport({ readTimeout: e.target.value })} />
            </Field>
            <Field label="Write" code="write_timeout">
              <Input className="font-mono" placeholder="300s" value={proxy.transport?.writeTimeout || ""} onChange={(e) => updateTransport({ writeTimeout: e.target.value })} />
            </Field>
          </div>
          <HeaderOpsEditor
            label="Upstream request headers"
            code="header_up"
            ops={proxy.headersUp || []}
            onChange={(headersUp) => onChange(matcher, { ...proxy, headersUp })}
          />
          <HeaderOpsEditor
            label="Downstream response headers"
            code="header_down"
            ops={proxy.headersDown || []}
            onChange={(headersDown) => onChange(matcher, { ...proxy, headersDown })}
          />
        </div>
      )}
    </div>
  )
}

function HeaderOpsEditor({
  label,
  code,
  ops,
  onChange,
}: {
  label: string
  code?: string
  ops: HeaderOp[]
  onChange: (ops: HeaderOp[]) => void
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
          {label}
          {code && <code className="rounded bg-zinc-900 px-1 py-px text-[10px] font-normal text-zinc-500">{code}</code>}
          <span className="text-zinc-600 tabular">({ops.length})</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onChange([...ops, { op: "set", field: "X-Custom", value: "" }])}
        >
          <Plus /> Rule
        </Button>
      </div>
      {ops.length > 0 && (
        <div className="overflow-hidden rounded-md border border-zinc-800">
          <div className="grid grid-cols-[84px_1fr_1fr_28px] gap-px border-b border-zinc-800 bg-zinc-900/60 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            <span className="px-2 py-1">Op</span>
            <span className="px-2 py-1">Header</span>
            <span className="px-2 py-1">Value</span>
            <span />
          </div>
          {ops.map((item, idx) => (
            <div key={item.id || idx} className="grid grid-cols-[84px_1fr_1fr_28px] items-center gap-1 border-b border-zinc-900 p-1 last:border-b-0">
              <Select
                value={item.op}
                onChange={(e) => {
                  const next = [...ops]
                  next[idx] = { ...item, op: e.target.value as HeaderOp["op"] }
                  onChange(next)
                }}
                className="h-6 text-[11px]"
              >
                <option value="set">set</option>
                <option value="add">+ add</option>
                <option value="delete">− delete</option>
              </Select>
              <Input
                className="h-6 font-mono text-[11px]"
                placeholder="Header-Name"
                value={item.field}
                onChange={(e) => {
                  const next = [...ops]
                  next[idx] = { ...item, field: e.target.value }
                  onChange(next)
                }}
              />
              <Input
                className="h-6 font-mono text-[11px]"
                placeholder={item.op === "delete" ? "—" : "value"}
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
                size="icon-xs"
                className="hover:bg-red-500/10 hover:text-red-400"
                onClick={() => onChange(ops.filter((_, i) => i !== idx))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
