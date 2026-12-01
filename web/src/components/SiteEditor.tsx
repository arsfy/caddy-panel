import { AlertTriangle, Copy, Globe, Lock, Plus, Power, Route as RouteIcon, Settings2, Trash2, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { CodeEditor } from "@/components/ui/code-editor"
import { Input, Select, Textarea, WordsInput } from "@/components/ui/input"
import {
  Badge,
  Callout,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Panel,
  ProgressBar,
  Switch,
  Tooltip,
} from "@/components/ui/primitives"
import { api } from "@/lib/api"
import { useHotkey } from "@/lib/hooks"
import type { FileDetailResponse, FileDiff, SiteBlockView, SiteFileView } from "@/lib/types"
import { cn } from "@/lib/utils"
import { FileDiffList, UnifiedTextDiff } from "./DiffView"
import { type EditorMode, EditorToolbar, SaveButton, SettingRow, UnsavedBar } from "./EditorChrome"
import { RouteTreeEditor } from "./RouteTreeEditor"

function countEntries(entries?: SiteBlockView["entries"]): number {
  if (!entries) return 0
  return entries.reduce((n, e) => n + 1 + countEntries(e.children), 0)
}

export function SiteEditor({
  file,
  saving,
  onSaveSiteView,
  onSaveRaw,
  onDeleteSite,
  onDuplicateSite,
  onNotify,
  onDirtyChange,
}: {
  file: FileDetailResponse
  saving: boolean
  onSaveSiteView: (siteView: SiteFileView) => Promise<void>
  onSaveRaw: (raw: string) => Promise<void>
  onDeleteSite: () => Promise<void>
  onDuplicateSite: () => void
  onNotify: (msg: string, isError?: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [mode, setMode] = useState<EditorMode>("visual")
  const [switching, setSwitching] = useState(false)
  const [siteView, setSiteView] = useState<SiteFileView | null>(file.siteView || null)
  const [rawText, setRawText] = useState<string>(file.raw)
  const [activeBlockIdx, setActiveBlockIdx] = useState(0)
  const [dirtyMode, setDirtyMode] = useState<"none" | "visual" | "raw">("none")
  const [liveDiff, setLiveDiff] = useState<FileDiff>(file.diffFromActive)
  const [addressDraft, setAddressDraft] = useState("")
  const siteSlug = file.path.replace(/^sites\//, "").replace(/\.caddy$/, "")
  const defaultRootPath = `/srv/sites/${siteSlug}`

  const [enableModalOpen, setEnableModalOpen] = useState(false)
  const [enableDiffText, setEnableDiffText] = useState("")
  const [enablePreviewing, setEnablePreviewing] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const resetFromFile = () => {
    setSiteView(file.siteView ? structuredClone(file.siteView) : null)
    setRawText(file.raw)
    setLiveDiff(file.diffFromActive)
    setDirtyMode("none")
    setAddressDraft("")
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset local edits only when a different file/version is loaded
  useEffect(() => {
    resetFromFile()
    setActiveBlockIdx(0)
    if (!file.siteView && file.parseError) {
      setMode("raw")
    }
  }, [file.path, file.raw, file.draftVersion])

  const dirty = dirtyMode !== "none"
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const switchTab = async (target: EditorMode) => {
    if (target === mode || switching) return
    setSwitching(true)
    try {
      if (dirtyMode === "visual" && siteView && (target === "raw" || target === "diff")) {
        const res = await api.previewPatch({ path: file.path, baseRaw: file.raw, siteView })
        setRawText(res.raw)
        setLiveDiff(res.diffFromActive)
      } else if (dirtyMode === "raw" && (target === "visual" || target === "diff")) {
        const res = await api.previewPatch({ path: file.path, baseRaw: file.raw, raw: rawText })
        if (res.siteView) setSiteView(res.siteView)
        setLiveDiff(res.diffFromActive)
      }
      setMode(target)
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : "Failed to parse Caddyfile syntax; please fix errors in Raw Caddyfile first",
        true
      )
    } finally {
      setSwitching(false)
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
      setEnablePreviewing(true)
      try {
        const preview = await api.previewPatch({
          path: file.path,
          baseRaw: file.raw,
          siteView: { ...siteView, disabled: false },
        })
        setEnableDiffText(preview.diffFromBefore.unified || file.siteView?.enableDiff || "")
        setEnableModalOpen(true)
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "Failed to generate enable preview", true)
      } finally {
        setEnablePreviewing(false)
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
    if (saving) return
    if (mode === "raw" || dirtyMode === "raw" || !siteView) {
      await onSaveRaw(rawText)
    } else {
      await onSaveSiteView(siteView)
    }
  }

  useHotkey("mod+s", () => void handleSave())

  const addAddresses = () => {
    if (!currentBlock || !addressDraft.trim()) return
    const parts = addressDraft
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    updateBlock(activeBlockIdx, { addresses: [...currentBlock.addresses, ...parts] })
    setAddressDraft("")
  }

  const currentBlock = siteView?.blocks?.[activeBlockIdx]
  const diffCount = liveDiff && liveDiff.status !== "unchanged" ? liveDiff.additions + liveDiff.deletions : 0

  return (
    <div className="relative flex h-full flex-col animate-fade-in">
      <EditorToolbar
        icon={
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
              siteView?.disabled
                ? "border-zinc-800 bg-zinc-900 text-zinc-500"
                : "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
            )}
          >
            <Globe className="h-3.5 w-3.5" />
          </span>
        }
        title={file.path}
        subtitle={
          <>
            {siteView?.blocks.length ?? 0} block{siteView?.blocks.length === 1 ? "" : "s"} ·{" "}
            {siteView?.blocks.reduce((n, b) => n + b.addresses.length, 0) ?? 0} addresses · base rev #
            {file.baseRevision} · draft v{file.draftVersion}
          </>
        }
        badges={
          <>
            {siteView?.disabled ? (
              <Badge variant="amber" dot>
                Disabled
              </Badge>
            ) : (
              <Badge variant="emerald" dot>
                Enabled
              </Badge>
            )}
            {file.modified && <Badge variant="sky">Draft modified</Badge>}
            {dirty && <Badge variant="amber">Unsaved</Badge>}
          </>
        }
        mode={mode}
        onModeChange={switchTab}
        switching={switching}
        diffCount={diffCount}
        actions={
          <>
            <Tooltip content={siteView?.disabled ? "Preview diff & enable site" : "Comment out this site"}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={enablePreviewing}
                disabled={!siteView || saving}
                onClick={handleToggleDisableClick}
              >
                <Power />
                {siteView?.disabled ? "Enable" : "Disable"}
              </Button>
            </Tooltip>
            <Tooltip content="Duplicate site">
              <Button type="button" variant="outline" size="icon" onClick={onDuplicateSite}>
                <Copy />
              </Button>
            </Tooltip>
            <Tooltip content="Delete site file">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-400"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 />
              </Button>
            </Tooltip>
            <SaveButton saving={saving} dirty={dirty} onClick={handleSave} />
          </>
        }
      />
      <ProgressBar active={switching || saving} className="-mb-0.5" />

      {siteView?.disabled && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/20 bg-amber-500/[0.06] px-4 py-1.5 text-[11.5px] text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            This site is commented out in the draft and ignored by Caddy at runtime.
          </div>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            loading={enablePreviewing}
            onClick={handleToggleDisableClick}
          >
            Preview diff & enable
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {file.parseError && (
          <div className="px-4 pt-3">
            <Callout tone="red" title="Parse error">
              <span className="font-mono text-[11px]">{file.parseError}</span>
            </Callout>
          </div>
        )}

        {mode === "visual" && !siteView && (
          <EmptyState
            icon={AlertTriangle}
            title="Visual editor unavailable"
            description="This file could not be parsed into a structured view. Fix it in Raw mode first."
            action={
              <Button size="sm" variant="secondary" onClick={() => setMode("raw")}>
                Open Raw editor
              </Button>
            }
          />
        )}

        {mode === "visual" && siteView && (
          <div className="pb-20">
            {/* Block tab strip */}
            <div className="sticky top-0 z-10 overflow-y-hidden flex items-center gap-1 overflow-x-auto border-b border-zinc-800 bg-zinc-950/95 px-4 backdrop-blur">
              {siteView.blocks.map((b, idx) => (
                <button
                  key={b.id || idx}
                  type="button"
                  onClick={() => setActiveBlockIdx(idx)}
                  className={cn(
                    "relative -mb-px flex h-8 shrink-0 items-center gap-1.5 border-b-2 px-2.5 font-mono text-[11px] transition-colors cursor-pointer",
                    activeBlockIdx === idx
                      ? "border-emerald-400 text-zinc-50"
                      : "border-transparent text-zinc-500 hover:text-zinc-200"
                  )}
                >
                  <span className="rounded bg-zinc-800/80 px-1 text-[10px] text-zinc-400 tabular">{idx + 1}</span>
                  <span className="max-w-55 truncate">{b.addresses[0] || "unnamed"}</span>
                  {b.addresses.length > 1 && <span className="text-zinc-600">+{b.addresses.length - 1}</span>}
                </button>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="ml-1 shrink-0"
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
                <Plus /> Block
              </Button>
              {siteView.blocks.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="ml-auto shrink-0 text-zinc-500 hover:bg-red-500/10 hover:text-red-400"
                  onClick={() => {
                    const next = siteView.blocks.filter((_, i) => i !== activeBlockIdx)
                    setSiteView({ ...siteView, blocks: next })
                    setActiveBlockIdx(0)
                    setDirtyMode("visual")
                  }}
                >
                  <Trash2 /> Remove block {activeBlockIdx + 1}
                </Button>
              )}
            </div>

            {currentBlock && (
              <div key={activeBlockIdx} className="mx-auto max-w-300 space-y-3 p-4 animate-fade-in">
                {/* Addresses */}
                <Panel
                  icon={Globe}
                  title="Site addresses"
                  description="Bare domains enable automatic HTTPS; prefix with http:// for plain HTTP"
                  actions={
                    <span className="text-[10.5px] text-zinc-500 tabular">{currentBlock.addresses.length} total</span>
                  }
                  bodyClassName="p-2"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    {currentBlock.addresses.map((addr, ai) => (
                      <span
                        key={ai}
                        className="group/addr inline-flex h-6 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 pl-2 pr-0.5 font-mono text-[11px] text-zinc-200"
                      >
                        {addr.startsWith("http://") ? (
                          <span className="text-[9.5px] font-semibold text-amber-400/80">HTTP</span>
                        ) : (
                          <Lock className="h-2.5 w-2.5 text-emerald-400/80" />
                        )}
                        {addr.replace(/^https?:\/\//, "")}
                        <button
                          type="button"
                          onClick={() =>
                            updateBlock(activeBlockIdx, {
                              addresses: currentBlock.addresses.filter((_, i) => i !== ai),
                            })
                          }
                          className="rounded p-0.5 text-zinc-600 transition-colors hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                          aria-label={`Remove ${addr}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    <div className="flex min-w-65 flex-1 items-center gap-1">
                      <Input
                        className="h-6 border-dashed font-mono text-[11px]"
                        placeholder="Add domain or http://domain — press Enter"
                        value={addressDraft}
                        onChange={(e) => setAddressDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            addAddresses()
                          }
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        disabled={!addressDraft.trim()}
                        onClick={addAddresses}
                      >
                        <Plus /> Add
                      </Button>
                    </div>
                  </div>
                </Panel>

                {/* Base directives */}
                <Panel icon={Settings2} title="Base directives" flush>
                  <div className="divide-y divide-zinc-800/70">
                    <SettingRow
                      title="TLS certificate"
                      code="tls"
                      description="How certificates are obtained for this block"
                    >
                      <div className="space-y-1.5">
                        <Select
                          value={currentBlock.tls.mode || "auto"}
                          onChange={(e) =>
                            updateBlock(activeBlockIdx, { tls: { ...currentBlock.tls, mode: e.target.value } })
                          }
                          className="max-w-md"
                        >
                          <option value="auto">Automatic (ACME / HTTP auto-detected)</option>
                          <option value="internal">Internal self-signed (tls internal)</option>
                          <option value="custom_files">Custom certificate & key files</option>
                          <option value="raw">Custom raw TLS block</option>
                        </Select>
                        {currentBlock.tls.mode === "custom_files" && (
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            <Input
                              className="font-mono"
                              placeholder="/path/to/fullchain.pem"
                              value={currentBlock.tls.certFile || ""}
                              onChange={(e) =>
                                updateBlock(activeBlockIdx, { tls: { ...currentBlock.tls, certFile: e.target.value } })
                              }
                            />
                            <Input
                              className="font-mono"
                              placeholder="/path/to/privkey.pem"
                              value={currentBlock.tls.keyFile || ""}
                              onChange={(e) =>
                                updateBlock(activeBlockIdx, { tls: { ...currentBlock.tls, keyFile: e.target.value } })
                              }
                            />
                          </div>
                        )}
                        {currentBlock.tls.mode === "raw" && (
                          <Textarea
                            className="font-mono"
                            spellCheck={false}
                            value={currentBlock.tls.raw || ""}
                            onChange={(e) =>
                              updateBlock(activeBlockIdx, { tls: { ...currentBlock.tls, raw: e.target.value } })
                            }
                          />
                        )}
                      </div>
                    </SettingRow>

                    <SettingRow
                      title="Static root"
                      code="root"
                      description="Container path for file-based handlers"
                      control={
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
                      }
                    >
                      <Input
                        className="max-w-md font-mono"
                        placeholder={defaultRootPath}
                        disabled={!currentBlock.root.enabled}
                        value={currentBlock.root.path || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, { root: { ...currentBlock.root, path: e.target.value } })
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      title="Max request body"
                      description="request_body.max_size"
                      control={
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
                      }
                    >
                      <Input
                        className="max-w-50 font-mono"
                        placeholder="2048MiB / 5GiB"
                        disabled={!currentBlock.requestBody.enabled}
                        value={currentBlock.requestBody.maxSize || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            requestBody: { ...currentBlock.requestBody, maxSize: e.target.value },
                          })
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      title="Shared logging & compression"
                      description="Log filename identifier is passed as args[0]"
                      control={
                        <Switch
                          checked={currentBlock.commonLog.enabled}
                          onCheckedChange={(enabled) =>
                            updateBlock(activeBlockIdx, {
                              commonLog: {
                                ...currentBlock.commonLog,
                                enabled,
                                logName: currentBlock.commonLog.logName || siteSlug,
                              },
                            })
                          }
                        />
                      }
                    >
                      <Input
                        className="max-w-65 font-mono"
                        placeholder="log name"
                        disabled={!currentBlock.commonLog.enabled}
                        value={currentBlock.commonLog.logName || ""}
                        onChange={(e) =>
                          updateBlock(activeBlockIdx, {
                            commonLog: { ...currentBlock.commonLog, logName: e.target.value },
                          })
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      title="Standalone compression"
                      description="encode"
                      control={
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
                      }
                    >
                      <WordsInput
                        className="max-w-65 font-mono"
                        placeholder="zstd gzip"
                        disabled={!currentBlock.encode.enabled}
                        value={currentBlock.encode.algorithms}
                        onChange={(words) =>
                          updateBlock(activeBlockIdx, {
                            encode: { ...currentBlock.encode, algorithms: words },
                          })
                        }
                      />
                    </SettingRow>
                  </div>
                </Panel>

                {/* Routes */}
                <Panel
                  icon={RouteIcon}
                  title="Routes & handlers"
                  description="Only modified AST spans are patched; comments, snippet imports and sibling directives stay byte-identical"
                  actions={
                    <span className="text-[10.5px] text-zinc-500 tabular">
                      {countEntries(currentBlock.entries)} directives
                    </span>
                  }
                  bodyClassName="p-2"
                >
                  <RouteTreeEditor
                    entries={currentBlock.entries || []}
                    onChange={(entries) => updateBlock(activeBlockIdx, { entries })}
                  />
                </Panel>
              </div>
            )}
          </div>
        )}

        {mode === "raw" && (
          <div className="flex h-full flex-col gap-1.5 p-4 pb-16 animate-fade-in">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Shares the same draft as the Visual editor · supports any plugin directive</span>
              <span className="font-mono tabular">{rawText.split("\n").length} lines</span>
            </div>
            <CodeEditor
              className="flex-1"
              value={rawText}
              onChange={(v) => {
                setRawText(v)
                setDirtyMode("raw")
              }}
            />
          </div>
        )}

        {mode === "diff" && (
          <div className="mx-auto max-w-300 space-y-2 p-4 pb-16 animate-fade-in">
            <div className="text-[11px] text-zinc-500">
              Compared with the active running configuration (revision #{file.activeRevision})
            </div>
            <FileDiffList diffs={liveDiff.status === "unchanged" ? [] : [liveDiff]} />
          </div>
        )}
      </div>

      <UnsavedBar visible={dirty} saving={saving} onSave={handleSave} onDiscard={resetFromFile} />

      {/* Enable disabled site — diff confirmation */}
      <Dialog open={enableModalOpen} onOpenChange={setEnableModalOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader icon={Power} tone="emerald">
            <DialogTitle>Enable site · {file.path}</DialogTitle>
            <DialogDescription>
              Removes the outer comment markers so Caddy loads this site into active routing. Review the diff before
              proceeding.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <UnifiedTextDiff unified={enableDiffText} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEnableModalOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={confirmEnableSite}>
              <Power /> Enable & save to draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        icon={Trash2}
        title={`Delete ${file.path}?`}
        description="Removes the file from the current draft. Restore it by resetting the draft before publishing, or by rolling back to a previous revision afterwards."
        confirmLabel="Delete site"
        loading={deleting}
        onConfirm={async () => {
          setDeleting(true)
          try {
            await onDeleteSite()
          } finally {
            setDeleting(false)
            setDeleteConfirmOpen(false)
          }
        }}
      />
    </div>
  )
}
