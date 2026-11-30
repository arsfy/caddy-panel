import { useEffect, useState } from "react"
import { FileCode2, GitCompare, Plus, Save, Sliders, Trash2 } from "lucide-react"
import { api } from "@/lib/api"
import type { FileDetailResponse, FileDiff, GlobalFileView, GlobalLogView } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input, Textarea } from "@/components/ui/input"
import { Badge, Switch } from "@/components/ui/primitives"
import { FileDiffList } from "./DiffView"

export function GlobalEditor({
  file,
  saving,
  onSaveGlobalView,
  onSaveRaw,
  onNotify,
}: {
  file: FileDetailResponse
  saving: boolean
  onSaveGlobalView: (gv: GlobalFileView) => Promise<void>
  onSaveRaw: (raw: string) => Promise<void>
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [mode, setMode] = useState<"visual" | "raw" | "diff">("visual")
  const [gv, setGv] = useState<GlobalFileView | null>(file.globalView || null)
  const [rawText, setRawText] = useState(file.raw)
  const [dirtyMode, setDirtyMode] = useState<"none" | "visual" | "raw">("none")
  const [liveDiff, setLiveDiff] = useState<FileDiff>(file.diffFromActive)

  useEffect(() => {
    setGv(file.globalView ? structuredClone(file.globalView) : null)
    setRawText(file.raw)
    setLiveDiff(file.diffFromActive)
    setDirtyMode("none")
    if (!file.globalView && file.parseError) {
      setMode("raw")
    }
  }, [file.path, file.raw, file.draftVersion])

  const switchTab = async (target: "visual" | "raw" | "diff") => {
    if (target === mode) return
    try {
      if (dirtyMode === "visual" && gv && (target === "raw" || target === "diff")) {
        const res = await api.previewPatch({
          path: "Caddyfile",
          baseRaw: file.raw,
          globalView: gv,
        })
        setRawText(res.raw)
        setLiveDiff(res.diffFromActive)
      } else if (dirtyMode === "raw" && (target === "visual" || target === "diff")) {
        const res = await api.previewPatch({
          path: "Caddyfile",
          baseRaw: file.raw,
          raw: rawText,
        })
        if (res.globalView) setGv(res.globalView)
        setLiveDiff(res.diffFromActive)
      }
      setMode(target)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "解析主配置文件失败", true)
    }
  }

  const updateGv = (patch: Partial<GlobalFileView>) => {
    if (!gv) return
    setGv({ ...gv, ...patch })
    setDirtyMode("visual")
  }

  const handleSave = async () => {
    if (mode === "raw" || dirtyMode === "raw" || !gv) {
      await onSaveRaw(rawText)
    } else {
      await onSaveGlobalView(gv)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/90 bg-zinc-950 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-sm font-semibold text-zinc-100">
            Caddyfile（全局选项与共用片段）
          </span>
          {file.modified && <Badge variant="amber">草稿已改</Badge>}
          {dirtyMode !== "none" && <Badge variant="default">未保存编辑</Badge>}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => switchTab("visual")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                mode === "visual" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Sliders className="h-3.5 w-3.5" /> 可视化配置
            </button>
            <button
              type="button"
              onClick={() => switchTab("raw")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                mode === "raw" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" /> Caddyfile 原文
            </button>
            <button
              type="button"
              onClick={() => switchTab("diff")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                mode === "diff" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" /> 变更对比
            </button>
          </div>

          <Button size="sm" disabled={saving} onClick={handleSave}>
            <Save className="h-3.5 w-3.5" />
            {saving ? "保存中..." : "保存草稿"}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {mode === "visual" && gv && (
          <div className="mx-auto max-w-5xl space-y-6">
            {/* ACME & Metrics */}
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950/50 p-4">
                <label className="block text-xs font-medium text-zinc-200">
                  ACME 证书联系邮箱 (email)
                </label>
                <Input
                  className="font-mono"
                  placeholder="admin@example.com"
                  value={gv.email || ""}
                  onChange={(e) => updateGv({ email: e.target.value })}
                />
              </div>

              <div className="space-y-3 rounded-md border border-zinc-800 bg-zinc-950/50 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-200">
                    全局 Prometheus 指标采集 (metrics)
                  </span>
                  <Switch
                    checked={gv.metrics.enabled}
                    onCheckedChange={(enabled) =>
                      updateGv({ metrics: { ...gv.metrics, enabled } })
                    }
                  />
                </div>
                {gv.metrics.enabled && (
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <Switch
                      checked={Boolean(gv.metrics.perHost)}
                      onCheckedChange={(perHost) =>
                        updateGv({ metrics: { ...gv.metrics, perHost } })
                      }
                    />
                    按域名拆分指标维度 (per_host)
                  </label>
                )}
              </div>
            </section>

            {/* Servers & Trusted Proxies */}
            <section className="space-y-3 border-t border-zinc-800/80 pt-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    可信代理与客户端 IP 头 (servers / trusted_proxies)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    combine 与 cloudflare 模式依赖基础镜像或构建器中的对应 IP 源插件
                  </p>
                </div>
                <Switch
                  checked={gv.servers.enabled}
                  onCheckedChange={(enabled) =>
                    updateGv({
                      servers: {
                        ...gv.servers,
                        enabled,
                        trustedMode: gv.servers.trustedMode || "combine",
                      },
                    })
                  }
                />
              </div>

              {gv.servers.enabled && (
                <div className="grid grid-cols-1 gap-3 rounded-md border border-zinc-800 bg-zinc-950/50 p-4 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">可信代理源模式</label>
                    <select
                      value={gv.servers.trustedMode || "combine"}
                      onChange={(e) =>
                        updateGv({
                          servers: { ...gv.servers, trustedMode: e.target.value },
                        })
                      }
                      className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                    >
                      <option value="combine">combine（组合 Cloudflare + 静态网段）</option>
                      <option value="cloudflare">仅 Cloudflare IP</option>
                      <option value="static">仅 static 静态网段</option>
                      <option value="none">不配置 trusted_proxies</option>
                    </select>
                  </div>

                  {gv.servers.trustedMode === "combine" && (
                    <div className="flex items-end pb-1.5">
                      <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                        <Switch
                          checked={Boolean(gv.servers.useCloudflare)}
                          onCheckedChange={(useCloudflare) =>
                            updateGv({ servers: { ...gv.servers, useCloudflare } })
                          }
                        />
                        包含 Cloudflare 官方网段
                      </label>
                    </div>
                  )}

                  {(gv.servers.trustedMode === "combine" ||
                    gv.servers.trustedMode === "static") && (
                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">
                        静态可信网段（空格分隔）
                      </label>
                      <Input
                        className="font-mono"
                        placeholder="private_ranges 127.0.0.1/8"
                        value={(gv.servers.staticRanges || []).join(" ")}
                        onChange={(e) =>
                          updateGv({
                            servers: {
                              ...gv.servers,
                              staticRanges: e.target.value.trim()
                                ? e.target.value.trim().split(/\s+/)
                                : [],
                            },
                          })
                        }
                      />
                    </div>
                  )}

                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      客户端真实 IP 请求头优先级 (client_ip_headers，空格分隔)
                    </label>
                    <Input
                      className="font-mono"
                      placeholder="CF-Connecting-IP X-Forwarded-For"
                      value={(gv.servers.clientIpHeaders || []).join(" ")}
                      onChange={(e) =>
                        updateGv({
                          servers: {
                            ...gv.servers,
                            clientIpHeaders: e.target.value.trim()
                              ? e.target.value.trim().split(/\s+/)
                              : [],
                          },
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </section>

            {/* Global Logs */}
            <section className="space-y-3 border-t border-zinc-800/80 pt-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    全局日志策略 (log)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    注意：修改同一日志文件路径的滚动参数（roll_size / roll_keep）在发布时需确认重启 Caddy 子进程
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const next: GlobalLogView[] = [
                      ...(gv.logs || []),
                      {
                        name: "custom_log",
                        outputFile: "/var/log/caddy/custom.log",
                        rollSize: "100MiB",
                        rollKeep: "10",
                      },
                    ]
                    updateGv({ logs: next })
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> 新增全局日志规则
                </Button>
              </div>

              <div className="space-y-3">
                {(gv.logs || []).map((lg, idx) => (
                  <div
                    key={lg.id || idx}
                    className="space-y-3 rounded-md border border-zinc-800 bg-zinc-950/50 p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-medium text-emerald-400">
                        log {lg.name || "(未命名)"}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          updateGv({ logs: (gv.logs || []).filter((_, i) => i !== idx) })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-zinc-500 hover:text-red-400" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">日志器名称</label>
                        <Input
                          className="font-mono"
                          value={lg.name}
                          onChange={(e) => {
                            const next = [...(gv.logs || [])]
                            next[idx] = { ...lg, name: e.target.value }
                            updateGv({ logs: next })
                          }}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          输出文件路径 (output file，留空则不写文件)
                        </label>
                        <Input
                          className="font-mono"
                          placeholder="/var/log/caddy/error.log"
                          value={lg.outputFile || ""}
                          onChange={(e) => {
                            const next = [...(gv.logs || [])]
                            next[idx] = { ...lg, outputFile: e.target.value }
                            updateGv({ logs: next })
                          }}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-zinc-400">roll_size</label>
                          <Input
                            className="font-mono"
                            placeholder="100MiB"
                            value={lg.rollSize || ""}
                            onChange={(e) => {
                              const next = [...(gv.logs || [])]
                              next[idx] = { ...lg, rollSize: e.target.value }
                              updateGv({ logs: next })
                            }}
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-zinc-400">roll_keep</label>
                          <Input
                            className="font-mono"
                            placeholder="10"
                            value={lg.rollKeep || ""}
                            onChange={(e) => {
                              const next = [...(gv.logs || [])]
                              next[idx] = { ...lg, rollKeep: e.target.value }
                              updateGv({ logs: next })
                            }}
                          />
                        </div>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          包含模块 (include，空格分隔)
                        </label>
                        <Input
                          className="font-mono"
                          placeholder="http.log.error"
                          value={(lg.include || []).join(" ")}
                          onChange={(e) => {
                            const next = [...(gv.logs || [])]
                            next[idx] = {
                              ...lg,
                              include: e.target.value.trim()
                                ? e.target.value.trim().split(/\s+/)
                                : [],
                            }
                            updateGv({ logs: next })
                          }}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          排除模块 (exclude，空格分隔)
                        </label>
                        <Input
                          className="font-mono"
                          placeholder="http.log.access http.log.error"
                          value={(lg.exclude || []).join(" ")}
                          onChange={(e) => {
                            const next = [...(gv.logs || [])]
                            next[idx] = {
                              ...lg,
                              exclude: e.target.value.trim()
                                ? e.target.value.trim().split(/\s+/)
                                : [],
                            }
                            updateGv({ logs: next })
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Shared Snippets */}
            <section className="space-y-3 border-t border-zinc-800/80 pt-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    共用片段定义 Snippets ((common) / (fs) / (bt_proxy) / (metrics_guard) 等)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    所有站点均可通过 import 引用以下片段，支持 {"{args[0]}"} 占位符
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    updateGv({
                      snippets: [
                        ...(gv.snippets || []),
                        { name: "new_snippet", body: "header -Server" },
                      ],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> 新增共用片段
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(gv.snippets || []).map((snip, idx) => (
                  <div
                    key={snip.id || idx}
                    className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950/50 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs text-zinc-500">(</span>
                        <Input
                          className="h-7 w-44 font-mono text-xs"
                          value={snip.name}
                          onChange={(e) => {
                            const next = [...(gv.snippets || [])]
                            next[idx] = { ...snip, name: e.target.value }
                            updateGv({ snippets: next })
                          }}
                        />
                        <span className="font-mono text-xs text-zinc-500">)</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          updateGv({
                            snippets: (gv.snippets || []).filter((_, i) => i !== idx),
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-zinc-500 hover:text-red-400" />
                      </Button>
                    </div>
                    <Textarea
                      className="min-h-[120px] font-mono text-xs leading-5"
                      spellCheck={false}
                      value={snip.body}
                      onChange={(e) => {
                        const next = [...(gv.snippets || [])]
                        next[idx] = { ...snip, body: e.target.value }
                        updateGv({ snippets: next })
                      }}
                    />
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {mode === "raw" && (
          <div className="mx-auto max-w-5xl space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>直接编辑主配置文件 Caddyfile 原文</span>
              <span className="font-mono">{rawText.split("\n").length} 行</span>
            </div>
            <Textarea
              className="min-h-[560px] font-mono text-xs leading-5"
              spellCheck={false}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value)
                setDirtyMode("raw")
              }}
            />
          </div>
        )}

        {mode === "diff" && (
          <div className="mx-auto max-w-5xl space-y-3">
            <FileDiffList diffs={liveDiff.status === "unchanged" ? [] : [liveDiff]} />
          </div>
        )}
      </div>
    </div>
  )
}
