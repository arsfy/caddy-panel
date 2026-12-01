import { useEffect, useState } from "react"
import {
  AlertTriangle,
  Copy,
  FileCode2,
  GitCompare,
  Plus,
  Power,
  Save,
  Sliders,
  Trash2,
} from "lucide-react"
import { api } from "@/lib/api"
import type { FileDetailResponse, FileDiff, SiteBlockView, SiteFileView } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input, Textarea } from "@/components/ui/input"
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Switch,
} from "@/components/ui/primitives"
import { FileDiffList, UnifiedTextDiff } from "./DiffView"
import { RouteTreeEditor } from "./RouteTreeEditor"

export function SiteEditor({
  file,
  saving,
  onSaveSiteView,
  onSaveRaw,
  onDeleteSite,
  onDuplicateSite,
  onNotify,
}: {
  file: FileDetailResponse
  saving: boolean
  onSaveSiteView: (siteView: SiteFileView) => Promise<void>
  onSaveRaw: (raw: string) => Promise<void>
  onDeleteSite: () => Promise<void>
  onDuplicateSite: () => void
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [mode, setMode] = useState<"visual" | "raw" | "diff">("visual")
  const [siteView, setSiteView] = useState<SiteFileView | null>(file.siteView || null)
  const [rawText, setRawText] = useState<string>(file.raw)
  const [activeBlockIdx, setActiveBlockIdx] = useState(0)
  const [dirtyMode, setDirtyMode] = useState<"none" | "visual" | "raw">("none")
  const [liveDiff, setLiveDiff] = useState<FileDiff>(file.diffFromActive)
  const [addressDraft, setAddressDraft] = useState("")
  const defaultRootPath = `/srv/sites/${file.path.replace(/^sites\//, "").replace(/\.caddy$/, "")}`

  // Enable confirmation dialog for disabled sites
  const [enableModalOpen, setEnableModalOpen] = useState(false)
  const [enableDiffText, setEnableDiffText] = useState("")
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  useEffect(() => {
    setSiteView(file.siteView ? structuredClone(file.siteView) : null)
    setRawText(file.raw)
    setLiveDiff(file.diffFromActive)
    setDirtyMode("none")
    setActiveBlockIdx(0)
    if (!file.siteView && file.parseError) {
      setMode("raw")
    }
  }, [file.path, file.raw, file.draftVersion])

  const switchTab = async (target: "visual" | "raw" | "diff") => {
    if (target === mode) return
    try {
      if (dirtyMode === "visual" && siteView && (target === "raw" || target === "diff")) {
        const res = await api.previewPatch({
          path: file.path,
          baseRaw: file.raw,
          siteView,
        })
        setRawText(res.raw)
        setLiveDiff(res.diffFromActive)
      } else if (dirtyMode === "raw" && (target === "visual" || target === "diff")) {
        const res = await api.previewPatch({
          path: file.path,
          baseRaw: file.raw,
          raw: rawText,
        })
        if (res.siteView) {
          setSiteView(res.siteView)
        }
        setLiveDiff(res.diffFromActive)
      }
      setMode(target)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Caddyfile 语法解析失败，请先修正原文", true)
    }
  }

  const updateBlock = (idx: number, patch: Partial<SiteBlockView>) => {
    if (!siteView) return
    const blocks = [...siteView.blocks]
    blocks[idx] = { ...blocks[idx], ...patch }
    setSiteView({ ...siteView, blocks })
    setDirtyMode("visual")
  }

  const handleToggleDisableClick = async () => {
    if (!siteView) return
    if (siteView.disabled) {
      // Show diff before enabling!
      try {
        const preview = await api.previewPatch({
          path: file.path,
          baseRaw: file.raw,
          siteView: { ...siteView, disabled: false },
        })
        setEnableDiffText(preview.diffFromBefore.unified || file.siteView?.enableDiff || "")
        setEnableModalOpen(true)
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "生成启用预览失败", true)
      }
    } else {
      await onSaveSiteView({ ...siteView, disabled: true })
    }
  }

  const confirmEnableSite = async () => {
    if (!siteView) return
    setEnableModalOpen(false)
    await onSaveSiteView({ ...siteView, disabled: false })
  }

  const handleSave = async () => {
    if (mode === "raw" || dirtyMode === "raw" || !siteView) {
      await onSaveRaw(rawText)
    } else {
      await onSaveSiteView(siteView)
    }
  }

  const currentBlock = siteView?.blocks?.[activeBlockIdx]

  return (
    <div className="flex h-full flex-col">
      {/* File Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/90 bg-zinc-950 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-sm font-semibold text-zinc-100">{file.path}</span>
          {siteView?.disabled ? (
            <Badge variant="amber">已停用（全注释导入）</Badge>
          ) : (
            <Badge variant="emerald">启用中</Badge>
          )}
          {file.modified && <Badge variant="amber">草稿已改</Badge>}
          {dirtyMode !== "none" && <Badge variant="default">未保存编辑</Badge>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => switchTab("visual")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                mode === "visual" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Sliders className="h-3.5 w-3.5" /> 可视化表单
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

          <Button type="button" variant="outline" size="sm" onClick={handleToggleDisableClick}>
            <Power className="h-3.5 w-3.5" />
            {siteView?.disabled ? "启用站点..." : "停用站点"}
          </Button>

          <Button type="button" variant="outline" size="sm" onClick={onDuplicateSite}>
            <Copy className="h-3.5 w-3.5" /> 复制
          </Button>

          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setDeleteConfirmOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" /> 删除
          </Button>

          <Button type="button" size="sm" disabled={saving} onClick={handleSave}>
            <Save className="h-3.5 w-3.5" />
            {saving ? "保存中..." : "保存草稿"}
          </Button>
        </div>
      </div>

      {/* Disabled Banner */}
      {siteView?.disabled && (
        <div className="flex items-center justify-between border-b border-amber-500/20 bg-amber-500/10 px-5 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              当前站点以全注释状态保存在草稿中（Caddy 运行时不会加载此站点）。启用前可预览将生效的配置 Diff。
            </span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={handleToggleDisableClick}>
            查看启用 Diff 并启用
          </Button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5">
        {mode === "visual" && siteView && (
          <div className="mx-auto max-w-5xl space-y-6">
            {/* Multi-Site Block Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {siteView.blocks.map((b, idx) => (
                  <button
                    key={b.id || idx}
                    type="button"
                    onClick={() => setActiveBlockIdx(idx)}
                    className={`rounded-md border px-3 py-1.5 font-mono text-xs transition-colors cursor-pointer ${
                      activeBlockIdx === idx
                        ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                        : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    站点块 #{idx + 1}: {b.addresses[0] || "未命名"}
                    {b.addresses.length > 1 ? ` (+${b.addresses.length - 1})` : ""}
                  </button>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const nextBlocks: SiteBlockView[] = [
                      ...siteView.blocks,
                      {
                        id: "",
                        addresses: ["http://new-block.example.com"],
                        commonLog: { enabled: false },
                        tls: { mode: "auto" },
                        root: { enabled: false },
                        encode: { enabled: false },
                        requestBody: { enabled: false },
                        customLog: { enabled: false },
                        entries: [{ kind: "respond", respond: { body: "OK", status: "200" } }],
                      },
                    ]
                    setSiteView({ ...siteView, blocks: nextBlocks })
                    setActiveBlockIdx(nextBlocks.length - 1)
                    setDirtyMode("visual")
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> 新增同文件站点块
                </Button>
              </div>
              {siteView.blocks.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-red-400 hover:text-red-300"
                  onClick={() => {
                    const next = siteView.blocks.filter((_, i) => i !== activeBlockIdx)
                    setSiteView({ ...siteView, blocks: next })
                    setActiveBlockIdx(0)
                    setDirtyMode("visual")
                  }}
                >
                  删除当前站点块
                </Button>
              )}
            </div>

            {currentBlock && (
              <div className="space-y-6">
                {/* Section 1: Addresses & Protocol */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      域名与监听地址 (HTTP / HTTPS)
                    </h3>
                    <span className="text-[11px] text-zinc-500">
                      裸域名默认自动启用 HTTPS；加 http:// 前缀仅监听 HTTP
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/60 p-2.5">
                    {currentBlock.addresses.map((addr, ai) => (
                      <span
                        key={ai}
                        className="inline-flex items-center gap-1.5 rounded bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-200 border border-zinc-800"
                      >
                        {addr}
                        <button
                          type="button"
                          onClick={() => {
                            const next = currentBlock.addresses.filter((_, i) => i !== ai)
                            updateBlock(activeBlockIdx, { addresses: next })
                          }}
                          className="text-zinc-500 hover:text-red-400 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <div className="flex min-w-[240px] flex-1 items-center gap-1.5">
                      <Input
                        className="h-7 font-mono text-xs"
                        placeholder="输入域名或 http://domain 回车添加"
                        value={addressDraft}
                        onChange={(e) => setAddressDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && addressDraft.trim()) {
                            e.preventDefault()
                            const parts = addressDraft
                              .split(/[,\s]+/)
                              .map((s) => s.trim())
                              .filter(Boolean)
                            updateBlock(activeBlockIdx, {
                              addresses: [...currentBlock.addresses, ...parts],
                            })
                            setAddressDraft("")
                          }
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          if (!addressDraft.trim()) return
                          const parts = addressDraft
                            .split(/[,\s]+/)
                            .map((s) => s.trim())
                            .filter(Boolean)
                          updateBlock(activeBlockIdx, {
                            addresses: [...currentBlock.addresses, ...parts],
                          })
                          setAddressDraft("")
                        }}
                      >
                        添加
                      </Button>
                    </div>
                  </div>
                </section>

                {/* Section 2: TLS, Root, Request Body, Common Snippet */}
                <section className="grid grid-cols-1 gap-4 border-t border-zinc-800/80 pt-5 md:grid-cols-2">
                  <div className="space-y-2 rounded-md border border-zinc-800/80 bg-zinc-950/40 p-3.5">
                    <div className="text-xs font-medium text-zinc-200">TLS 证书模式</div>
                    <select
                      value={currentBlock.tls.mode || "auto"}
                      onChange={(e) =>
                        updateBlock(activeBlockIdx, {
                          tls: { ...currentBlock.tls, mode: e.target.value },
                        })
                      }
                      className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                    >
                      <option value="auto">默认自动管理 (ACME / HTTP 自动识别)</option>
                      <option value="internal">内部自签证书 (tls internal)</option>
                      <option value="custom_files">指定证书与私钥文件路径</option>
                      <option value="raw">自定义 TLS 块原文</option>
                    </select>
                    {currentBlock.tls.mode === "custom_files" && (
                      <div className="grid grid-cols-1 gap-2 pt-1">
                        <Input
                          className="font-mono"
                          placeholder="/path/to/fullchain.pem"
                          value={currentBlock.tls.certFile || ""}
                          onChange={(e) =>
                            updateBlock(activeBlockIdx, {
                              tls: { ...currentBlock.tls, certFile: e.target.value },
                            })
                          }
                        />
                        <Input
                          className="font-mono"
                          placeholder="/path/to/privkey.pem"
                          value={currentBlock.tls.keyFile || ""}
                          onChange={(e) =>
                            updateBlock(activeBlockIdx, {
                              tls: { ...currentBlock.tls, keyFile: e.target.value },
                            })
                          }
                        />
                      </div>
                    )}
                    {currentBlock.tls.mode === "raw" && (
                      <Textarea
                        className="font-mono"
                        value={currentBlock.tls.raw || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            tls: { ...currentBlock.tls, raw: e.target.value },
                          })
                        }
                      />
                    )}
                  </div>

                  <div className="space-y-2 rounded-md border border-zinc-800/80 bg-zinc-950/40 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-200">
                        容器内的静态根目录 (root)
                      </span>
                      <Switch
                        checked={currentBlock.root.enabled}
                        onCheckedChange={(enabled) =>
                          updateBlock(activeBlockIdx, {
                            root: {
                              ...currentBlock.root,
                              enabled,
                              matcher: currentBlock.root.matcher || "*",
                              path: currentBlock.root.path || defaultRootPath,
                            },
                          })
                        }
                      />
                    </div>
                    {currentBlock.root.enabled && (
                      <Input
                        className="font-mono"
                        placeholder={defaultRootPath}
                        value={currentBlock.root.path || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            root: { ...currentBlock.root, path: e.target.value },
                          })
                        }
                      />
                    )}

                    <div className="flex items-center justify-between pt-2">
                      <span className="text-xs font-medium text-zinc-200">
                        请求体大小限制 (request_body.max_size)
                      </span>
                      <Switch
                        checked={currentBlock.requestBody.enabled}
                        onCheckedChange={(enabled) =>
                          updateBlock(activeBlockIdx, {
                            requestBody: {
                              ...currentBlock.requestBody,
                              enabled,
                              maxSize: currentBlock.requestBody.maxSize || "100MiB",
                            },
                          })
                        }
                      />
                    </div>
                    {currentBlock.requestBody.enabled && (
                      <Input
                        className="font-mono"
                        placeholder="例如 2048MiB / 5GiB / 10GiB"
                        value={currentBlock.requestBody.maxSize || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            requestBody: { ...currentBlock.requestBody, maxSize: e.target.value },
                          })
                        }
                      />
                    )}
                  </div>

                  <div className="space-y-2 rounded-md border border-zinc-800/80 bg-zinc-950/40 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-200">
                        引用通用日志与压缩片段 (import common)
                      </span>
                      <Switch
                        checked={currentBlock.commonLog.enabled}
                        onCheckedChange={(enabled) =>
                          updateBlock(activeBlockIdx, {
                            commonLog: {
                              ...currentBlock.commonLog,
                              enabled,
                              logName:
                                currentBlock.commonLog.logName ||
                                file.path.replace(/^sites\//, "").replace(/\.caddy$/, ""),
                            },
                          })
                        }
                      />
                    </div>
                    {currentBlock.commonLog.enabled && (
                      <Input
                        className="font-mono"
                        placeholder="日志文件名标识 (args[0])"
                        value={currentBlock.commonLog.logName || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            commonLog: { ...currentBlock.commonLog, logName: e.target.value },
                          })
                        }
                      />
                    )}
                  </div>

                  <div className="space-y-2 rounded-md border border-zinc-800/80 bg-zinc-950/40 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-200">
                        独立压缩配置 (encode)
                      </span>
                      <Switch
                        checked={currentBlock.encode.enabled}
                        onCheckedChange={(enabled) =>
                          updateBlock(activeBlockIdx, {
                            encode: {
                              ...currentBlock.encode,
                              enabled,
                              algorithms: currentBlock.encode.algorithms?.length
                                ? currentBlock.encode.algorithms
                                : ["zstd", "gzip"],
                            },
                          })
                        }
                      />
                    </div>
                    {currentBlock.encode.enabled && (
                      <Input
                        className="font-mono"
                        placeholder="zstd gzip"
                        value={(currentBlock.encode.algorithms || []).join(" ")}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            encode: {
                              ...currentBlock.encode,
                              algorithms: e.target.value.trim()
                                ? e.target.value.trim().split(/\s+/)
                                : [],
                            },
                          })
                        }
                      />
                    )}
                  </div>
                </section>

                {/* Section 3: Route Tree Editor */}
                <section className="space-y-3 border-t border-zinc-800/80 pt-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                        路由与处理器序列 (handle / handle_path / 匹配器 / 反代 / 静态 / 响应头)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        仅按源文本位置修改变更的节点，未改动的注释、片段引用及同级指令保持原字节不变
                      </p>
                    </div>
                  </div>

                  <RouteTreeEditor
                    entries={currentBlock.entries || []}
                    onChange={(entries) => updateBlock(activeBlockIdx, { entries })}
                  />
                </section>
              </div>
            )}
          </div>
        )}

        {mode === "raw" && (
          <div className="mx-auto max-w-5xl space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>直接编辑 {file.path} 原文（与可视化表单共享同一份 Caddyfile 草稿，支持任意插件指令）</span>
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
            <div className="text-xs text-zinc-400">
              相对于当前运行生效配置（修订 #{file.activeRevision}）的差异预览：
            </div>
            <FileDiffList diffs={liveDiff.status === "unchanged" ? [] : [liveDiff]} />
          </div>
        )}
      </div>

      {/* Enable Disabled Site Diff Confirmation Dialog */}
      <Dialog open={enableModalOpen} onOpenChange={setEnableModalOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>确认启用停用站点：{file.path}</DialogTitle>
            <DialogDescription>
              启用操作将移除外层注释符号使站点配置参与 Caddy 路由加载。请核对以下将生效的 Diff：
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[420px] overflow-y-auto py-2">
            <UnifiedTextDiff unified={enableDiffText} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEnableModalOpen(false)}>
              取消
            </Button>
            <Button onClick={confirmEnableSite}>确认启用并写入草稿</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除站点文件</DialogTitle>
            <DialogDescription>
              将从当前草稿中移除 {file.path}。发布前仍可通过重置草稿恢复，发布后也可通过历史修订回滚。
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setDeleteConfirmOpen(false)
                await onDeleteSite()
              }}
            >
              确认删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
