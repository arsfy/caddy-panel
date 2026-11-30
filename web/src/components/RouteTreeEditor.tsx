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
  handle: "handle 路由块",
  handle_path: "handle_path 去前缀路由",
  matcher: "@命名匹配器",
  reverse_proxy: "reverse_proxy 反向代理",
  import: "import 片段引用",
  file_server: "file_server 静态服务",
  try_files: "try_files 回退 (SPA)",
  rewrite: "rewrite 重写",
  redir: "redir 重定向",
  header: "header 响应头",
  respond: "respond 直接响应",
  metrics: "metrics 指标端点",
  raw: "自定义/插件指令",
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
          添加路由/指令
        </Button>
      </div>
    </div>
  )
}

function summarizeEntry(e: RouteEntryView): string {
  switch (e.kind) {
    case "handle":
    case "handle_path":
      return e.matcher ? `${e.matcher} (${e.children?.length || 0} 项)` : `默认兜底 (${e.children?.length || 0} 项)`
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
      return `${e.matcher ? e.matcher + " " : ""}(${e.header?.ops?.length || 0} 条头规则)`
    case "file_server":
      return e.fileServer?.index?.length ? `index: ${e.fileServer.index.join(" ")}` : "默认静态服务"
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
            title="上移"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === total - 1}
            onClick={onMoveDown}
            title="下移"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDelete}
            className="text-zinc-500 hover:text-red-400"
            title="删除"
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
                  <label className="mb-1 block text-[11px] text-zinc-400">路由块类型</label>
                  <select
                    value={entry.kind}
                    onChange={(e) =>
                      onChange({ ...entry, kind: e.target.value as "handle" | "handle_path" })
                    }
                    className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                  >
                    <option value="handle">handle（保留路径前缀）</option>
                    <option value="handle_path">handle_path（自动剥离匹配前缀）</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    路径或命名匹配器（留空代表默认兜底 handle）
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="例如 /api/* 或 @hls 或留空"
                    value={entry.matcher || ""}
                    onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                  />
                </div>
              </div>
              <div className="border-l-2 border-zinc-800 pl-3">
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                  子路由与指令序列（按顺序匹配执行）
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
                <label className="mb-1 block text-[11px] text-zinc-400">匹配器名称 (@开头)</label>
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
                <label className="mb-1 block text-[11px] text-zinc-400">匹配类型</label>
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
                  <option value="path">path（路径列表）</option>
                  <option value="path_regexp">path_regexp（正则表达式）</option>
                  <option value="method">method（HTTP 方法）</option>
                  <option value="header">header（请求头）</option>
                  <option value="expression">expression（CEL 表达式）</option>
                  <option value="not">not（取反匹配）</option>
                  <option value="block">多条件块原文</option>
                </select>
              </div>
              {entry.matcherDef.type === "block" ? (
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[11px] text-zinc-400">匹配器块原文</label>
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
                    参数（多个参数以空格分隔）
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="例如 /api/downloads /api/get"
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
                <label className="mb-1 block text-[11px] text-zinc-400">共用片段名</label>
                <Input
                  className="font-mono"
                  placeholder="例如 bt_proxy / fs / deny_sensitive / metrics_guard"
                  value={entry.importName || ""}
                  onChange={(e) => onChange({ ...entry, importName: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  片段参数（空格分隔，如 127.0.0.1:8080）
                </label>
                <Input
                  className="font-mono"
                  placeholder="例如 127.0.0.1:8080"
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
                  默认索引文件 (index，空格分隔)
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
                  允许目录浏览 (browse)
                </label>
              </div>
            </div>
          )}

          {entry.kind === "try_files" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                SPA 回退路径序列（空格分隔）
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
                <label className="mb-1 block text-[11px] text-zinc-400">匹配范围</label>
                <Input
                  className="font-mono"
                  value={entry.matcher || "*"}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">重写目标路径</label>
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
                <label className="mb-1 block text-[11px] text-zinc-400">匹配器（可选）</label>
                <Input
                  className="font-mono"
                  placeholder="留空代表全匹配"
                  value={entry.matcher || ""}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">目标 URL</label>
                <Input
                  className="font-mono"
                  placeholder="https://board.noy.asia"
                  value={entry.redirTo || ""}
                  onChange={(e) => onChange({ ...entry, redirTo: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">状态码</label>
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
                    匹配器（可选，如 @mp4_get）
                  </label>
                  <Input
                    className="font-mono"
                    placeholder="留空或填写 @matcher"
                    value={entry.matcher || ""}
                    onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                  />
                </div>
              </div>
              <HeaderOpsEditor
                label="响应头规则 (header)"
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
                <label className="mb-1 block text-[11px] text-zinc-400">匹配器（可选）</label>
                <Input
                  className="font-mono"
                  placeholder="例如 @metrics_denied"
                  value={entry.matcher || ""}
                  onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">响应体（可选）</label>
                <Input
                  className="font-mono"
                  placeholder={`例如 {"status": "ok"}`}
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
                <label className="mb-1 block text-[11px] text-zinc-400">HTTP 状态码</label>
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
                指标路径匹配器（可选，位于 handle /metrics* 内可留空）
              </label>
              <Input
                className="font-mono"
                placeholder="留空或 /metrics"
                value={entry.matcher || ""}
                onChange={(e) => onChange({ ...entry, matcher: e.target.value })}
              />
            </div>
          )}

          {entry.kind === "raw" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                指令原文（完整保留插件指令语法）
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
            反代上游地址 (Upstreams，多个地址用空格分隔)
          </label>
          <Input
            className="font-mono"
            placeholder="127.0.0.1:8080 或 https://arsfy.bearblog.dev"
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
            流式刷新间隔 (flush_interval)
          </label>
          <Input
            className="font-mono"
            placeholder="例如 -1（立即刷新）"
            value={proxy.flushInterval || ""}
            onChange={(e) => onChange(matcher, { ...proxy, flushInterval: e.target.value })}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            上游 Host 头 (header_up Host)
          </label>
          <Input
            className="font-mono"
            placeholder="{upstream_hostport} 或自定义域名"
            value={hostValue}
            onChange={(e) => setHostValue(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            TLS SNI 域名 (tls_server_name)
          </label>
          <Input
            className="font-mono"
            placeholder="例如 arsfy.bearblog.dev"
            value={proxy.transport?.tlsServerName || ""}
            onChange={(e) => updateTransport({ tlsServerName: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">
            引入片段 (如 bt_proxy_headers)
          </label>
          <Input
            className="font-mono"
            placeholder="留空或填写 bt_proxy_headers"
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
          <label className="mb-1 block text-[11px] text-zinc-400">连接超时 (dial_timeout)</label>
          <Input
            className="font-mono"
            placeholder="例如 60s / 10m / 6000s"
            value={proxy.transport?.dialTimeout || ""}
            onChange={(e) => updateTransport({ dialTimeout: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">读取超时 (read_timeout)</label>
          <Input
            className="font-mono"
            placeholder="例如 300s / 15m"
            value={proxy.transport?.readTimeout || ""}
            onChange={(e) => updateTransport({ readTimeout: e.target.value })}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-zinc-400">写入超时 (write_timeout)</label>
          <Input
            className="font-mono"
            placeholder="例如 300s / 15m"
            value={proxy.transport?.writeTimeout || ""}
            onChange={(e) => updateTransport({ writeTimeout: e.target.value })}
          />
        </div>
      </div>

      <HeaderOpsEditor
        label="向上游发送请求头 (header_up)"
        ops={proxy.headersUp || []}
        onChange={(headersUp) => onChange(matcher, { ...proxy, headersUp })}
      />

      <HeaderOpsEditor
        label="向下游返回响应头 (header_down)"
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
          <Plus className="h-3 w-3" /> 添加头规则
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
            <option value="set">设置</option>
            <option value="add">追加 (+)</option>
            <option value="delete">移除 (-)</option>
          </select>
          <Input
            className="h-7 font-mono text-[11px]"
            placeholder="Header 名称"
            value={item.field}
            onChange={(e) => {
              const next = [...ops]
              next[idx] = { ...item, field: e.target.value }
              onChange(next)
            }}
          />
          <Input
            className="h-7 font-mono text-[11px]"
            placeholder={item.op === "delete" ? "无需填写值" : "Header 值"}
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
