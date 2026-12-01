import {
  AlertTriangle,
  ArrowDownUp,
  ChevronRight,
  Download,
  FileArchive,
  FileText,
  FolderInput,
  GitBranch,
  Globe,
  History,
  type LucideIcon,
  PencilLine,
  Upload,
  X,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/input"
import {
  Badge,
  type BadgeVariant,
  Callout,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingState,
  ProgressBar,
  Segmented,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/primitives"
import { api, saveBlob } from "@/lib/api"
import type {
  DraftOverview,
  ExportFormat,
  ExportSource,
  ImportFilePlan,
  ImportOptions,
  ImportPreview,
  RevisionItem,
} from "@/lib/types"
import { cn, formatBytes, formatRelative } from "@/lib/utils"
import { FileDiffList } from "./DiffView"

export type TransferTab = "export" | "import"

const STATUS_BADGE: Record<ImportFilePlan["status"], { label: string; variant: BadgeVariant }> = {
  added: { label: "Add", variant: "emerald" },
  modified: { label: "Update", variant: "amber" },
  deleted: { label: "Delete", variant: "red" },
  unchanged: { label: "Same", variant: "zinc" },
  ignored: { label: "Skip", variant: "zinc" },
}

function SourceCard({
  active,
  icon: Icon,
  title,
  description,
  onClick,
  children,
}: {
  active: boolean
  icon: LucideIcon
  title: string
  description: React.ReactNode
  onClick: () => void
  children?: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-full flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-all cursor-pointer",
        active
          ? "border-emerald-500/50 bg-emerald-500/[0.07] ring-1 ring-emerald-500/20"
          : "border-zinc-800 bg-zinc-900/30 hover:border-zinc-700 hover:bg-zinc-900/60"
      )}
    >
      <Icon className={cn("h-3.5 w-3.5", active ? "text-emerald-400" : "text-zinc-500")} />
      <span className={cn("text-[12px] font-medium", active ? "text-zinc-50" : "text-zinc-300")}>{title}</span>
      <span className="text-[10.5px] leading-snug text-zinc-500">{description}</span>
      {children}
    </button>
  )
}

export function ConfigTransferDialog({
  open,
  onOpenChange,
  defaultTab = "export",
  draft,
  onImported,
  onNotify,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultTab?: TransferTab
  draft: DraftOverview | null
  onImported: (draft: DraftOverview) => void | Promise<void>
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [tab, setTab] = useState<TransferTab>(defaultTab)

  // Export state
  const [source, setSource] = useState<ExportSource>("draft")
  const [format, setFormat] = useState<ExportFormat>("zip")
  const [revisions, setRevisions] = useState<RevisionItem[]>([])
  const [revision, setRevision] = useState<number>(0)
  const [exporting, setExporting] = useState(false)

  // Import state
  const [file, setFile] = useState<File | null>(null)
  const [opts, setOpts] = useState<ImportOptions>({ mode: "merge", includeMain: false })
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [previewError, setPreviewError] = useState("")
  const [previewing, setPreviewing] = useState(false)
  const [applying, setApplying] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const previewSeq = useRef(0)

  useEffect(() => {
    if (!open) return
    setTab(defaultTab)
    setFile(null)
    setPreview(null)
    setPreviewError("")
    setExpanded(new Set())
    setOpts({ mode: "merge", includeMain: false })
    api
      .listRevisions()
      .then((r) => {
        setRevisions(r.revisions || [])
        setRevision((cur) => cur || r.revisions?.[0]?.revisionNumber || 0)
      })
      .catch(() => setRevisions([]))
  }, [open, defaultTab])

  // Re-run the dry-run preview whenever the file or options change.
  useEffect(() => {
    if (!file) return
    const seq = ++previewSeq.current
    setPreviewing(true)
    setPreviewError("")
    api
      .importPreview(file, opts)
      .then((p) => {
        if (seq !== previewSeq.current) return
        setPreview(p)
        setExpanded(new Set())
      })
      .catch((err) => {
        if (seq !== previewSeq.current) return
        setPreview(null)
        setPreviewError(err instanceof Error ? err.message : "Failed to read the upload")
      })
      .finally(() => {
        if (seq === previewSeq.current) setPreviewing(false)
      })
  }, [file, opts])

  const pickFile = (f: File | undefined | null) => {
    if (!f) return
    setPreview(null)
    setFile(f)
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const res = await api.exportConfig({ source, format, revision })
      saveBlob(res.blob, res.fileName)
      onNotify(`Exported ${res.fileCount} file(s) to ${res.fileName}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Export failed", true)
    } finally {
      setExporting(false)
    }
  }

  const handleApply = async () => {
    if (!file || !preview) return
    setApplying(true)
    try {
      const res = await api.importApply(file, opts, preview.baseRevision, preview.draftVersion)
      const p = res.preview
      onNotify(
        `Imported into draft v${res.draft.draftVersion}: ${p.added} added, ${p.modified} updated, ${p.deleted} deleted. Review and publish to apply.`
      )
      onOpenChange(false)
      await onImported(res.draft)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Import failed", true)
    } finally {
      setApplying(false)
    }
  }

  const changeCount = preview ? preview.added + preview.modified + preview.deleted : 0
  const siteCount = draft?.sites?.length ?? 0
  const activeRev = draft?.activeRevision

  return (
    <Dialog open={open} onOpenChange={(o) => !applying && onOpenChange(o)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader icon={ArrowDownUp} tone="emerald">
          <DialogTitle>Import / export configuration</DialogTitle>
          <DialogDescription>
            Move the main <code className="text-zinc-300">Caddyfile</code> and every{" "}
            <code className="text-zinc-300">sites/*.caddy</code> file between servers or into backups.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as TransferTab)} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="shrink-0 px-4">
            <TabsTrigger value="export">
              <Download /> Export
            </TabsTrigger>
            <TabsTrigger value="import">
              <Upload /> Import
            </TabsTrigger>
          </TabsList>
          <ProgressBar active={previewing || applying || exporting} />

          {/* ------------------------------ Export ------------------------------ */}
          <TabsContent value="export" className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
            <DialogBody className="space-y-4">
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Source</div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                  <SourceCard
                    active={source === "draft"}
                    icon={PencilLine}
                    title="Working draft"
                    description={
                      <>
                        {siteCount} site{siteCount === 1 ? "" : "s"} · draft v{draft?.draftVersion ?? "—"}
                        {draft?.hasUnpublishedChanges && (
                          <span className="text-amber-300"> · includes unpublished</span>
                        )}
                      </>
                    }
                    onClick={() => setSource("draft")}
                  />
                  <SourceCard
                    active={source === "active"}
                    icon={GitBranch}
                    title="Live configuration"
                    description={`Active revision #${activeRev ?? "—"} currently served by Caddy`}
                    onClick={() => setSource("active")}
                  />
                  <SourceCard
                    active={source === "revision"}
                    icon={History}
                    title="Specific revision"
                    description="Any snapshot from the revision history"
                    onClick={() => setSource("revision")}
                  />
                </div>
              </div>

              {source === "revision" && (
                <div className="space-y-1 animate-fade-in">
                  <div className="text-[11px] font-medium text-zinc-400">Revision</div>
                  <Select
                    value={revision || ""}
                    onChange={(e) => setRevision(Number(e.target.value))}
                    className="max-w-md font-mono"
                  >
                    {revisions.map((r) => (
                      <option key={r.revisionNumber} value={r.revisionNumber}>
                        #{r.revisionNumber} · {r.source} · {formatRelative(r.createdAt)}
                        {r.comment ? ` — ${r.comment}` : ""}
                        {r.isActive ? " (active)" : ""}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-zinc-400">Format</div>
                  <Segmented<ExportFormat>
                    value={format}
                    onChange={setFormat}
                    options={[
                      { value: "zip", label: ".zip" },
                      { value: "tar.gz", label: ".tar.gz" },
                    ]}
                  />
                </div>
                <div className="rounded-md border border-zinc-800 bg-zinc-900/40 px-3 py-2 font-mono text-[10.5px] leading-5 text-zinc-500">
                  <div>
                    <FileText className="mr-1.5 inline h-3 w-3" />
                    Caddyfile
                  </div>
                  <div>
                    <Globe className="mr-1.5 inline h-3 w-3" />
                    sites/*.caddy
                  </div>
                  <div>
                    <FileArchive className="mr-1.5 inline h-3 w-3" />
                    caddy-panel.json <span className="text-zinc-600">(manifest)</span>
                  </div>
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button
                size="sm"
                loading={exporting}
                disabled={source === "revision" && !revision}
                onClick={handleExport}
              >
                <Download /> {exporting ? "Preparing..." : "Download archive"}
              </Button>
            </DialogFooter>
          </TabsContent>

          {/* ------------------------------ Import ------------------------------ */}
          <TabsContent value="import" className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
            <DialogBody className="space-y-3">
              {!file ? (
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragOver(true)
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragOver(false)
                    pickFile(e.dataTransfer.files?.[0])
                  }}
                  className={cn(
                    "flex w-full flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center transition-colors cursor-pointer",
                    dragOver
                      ? "border-emerald-500/60 bg-emerald-500/[0.06]"
                      : "border-zinc-700 bg-zinc-900/30 hover:border-zinc-600 hover:bg-zinc-900/50"
                  )}
                >
                  <FolderInput className={cn("h-6 w-6", dragOver ? "text-emerald-400" : "text-zinc-500")} />
                  <span className="text-[12.5px] font-medium text-zinc-200">
                    Drop an export here, or click to choose a file
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    .zip, .tar.gz or .tar with <code>Caddyfile</code> and <code>sites/*.caddy</code> — or a single
                    .caddy / Caddyfile · max 10 MiB
                  </span>
                </button>
              ) : (
                <div className="flex items-center gap-2.5 rounded-md border border-zinc-800 bg-zinc-900/40 px-3 py-2">
                  <FileArchive className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] text-zinc-100">{file.name}</div>
                    <div className="text-[10.5px] text-zinc-500">
                      {formatBytes(file.size)}
                      {preview?.manifest && (
                        <>
                          {" "}
                          · exported from {preview.manifest.source}
                          {preview.manifest.revision ? ` #${preview.manifest.revision}` : ""} by{" "}
                          {preview.manifest.exportedBy} {formatRelative(preview.manifest.exportedAt)}
                        </>
                      )}
                    </div>
                  </div>
                  <Button size="xs" variant="ghost" disabled={applying} onClick={() => inputRef.current?.click()}>
                    Change
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Remove file"
                    disabled={applying}
                    onClick={() => {
                      previewSeq.current++
                      setFile(null)
                      setPreview(null)
                      setPreviewError("")
                    }}
                  >
                    <X />
                  </Button>
                </div>
              )}
              <input
                ref={inputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  pickFile(e.target.files?.[0])
                  e.target.value = ""
                }}
              />

              {/* Options */}
              <div className="grid grid-cols-1 gap-3 rounded-md border border-zinc-800/80 bg-zinc-900/25 p-2.5 sm:grid-cols-[auto_1fr]">
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-zinc-400">Mode</div>
                  <Segmented<ImportOptions["mode"]>
                    value={opts.mode}
                    onChange={(mode) => setOpts((o) => ({ ...o, mode }))}
                    options={[
                      { value: "merge", label: "Merge", hint: "Add new sites and update existing ones" },
                      { value: "replace", label: "Replace", hint: "Also delete sites that are not in the archive" },
                    ]}
                  />
                  <p className="text-[10.5px] text-zinc-500">
                    {opts.mode === "merge"
                      ? "Adds new sites and updates matching ones; other sites are kept."
                      : "Makes the draft's sites match the archive exactly; missing sites are deleted."}
                  </p>
                </div>
                <label
                  className={cn(
                    "flex items-start gap-2 self-start text-[11.5px] text-zinc-300 sm:justify-self-end",
                    preview && !preview.hasMain ? "opacity-40" : "cursor-pointer"
                  )}
                >
                  <Switch
                    className="mt-px"
                    checked={opts.includeMain}
                    disabled={Boolean(preview && !preview.hasMain)}
                    onCheckedChange={(includeMain) => setOpts((o) => ({ ...o, includeMain }))}
                  />
                  <span>
                    Also import the main Caddyfile
                    <span className="block text-[10.5px] text-zinc-500">
                      {preview && !preview.hasMain
                        ? "The upload has no Caddyfile"
                        : "Global options and shared snippets"}
                    </span>
                  </span>
                </label>
              </div>

              {/* Preview */}
              {file && previewing && !preview && <LoadingState label="Reading archive..." className="py-8" />}
              {previewError && (
                <Callout tone="red" title="Cannot import this file">
                  {previewError}
                </Callout>
              )}

              {preview && (
                <div className={cn("space-y-2 transition-opacity", previewing && "opacity-60")}>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Badge variant="emerald">+{preview.added} new</Badge>
                    <Badge variant="amber">~{preview.modified} updated</Badge>
                    {preview.mode === "replace" && <Badge variant="red">−{preview.deleted} deleted</Badge>}
                    <Badge variant="zinc">{preview.unchanged} unchanged</Badge>
                    {preview.skipped.length > 0 && <Badge variant="zinc">{preview.skipped.length} skipped</Badge>}
                  </div>

                  {preview.warnings.map((w) => (
                    <Callout key={w} tone="amber">
                      {w}
                    </Callout>
                  ))}

                  <div className="overflow-hidden rounded-md border border-zinc-800">
                    {preview.files.map((f) => {
                      const badge = STATUS_BADGE[f.status]
                      const canExpand = f.status !== "unchanged" && f.status !== "ignored"
                      const isOpen = expanded.has(f.path)
                      return (
                        <div key={f.path} className="border-b border-zinc-900 last:border-b-0">
                          <button
                            type="button"
                            disabled={!canExpand}
                            onClick={() =>
                              setExpanded((cur) => {
                                const next = new Set(cur)
                                if (next.has(f.path)) next.delete(f.path)
                                else next.add(f.path)
                                return next
                              })
                            }
                            className={cn(
                              "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px]",
                              canExpand ? "cursor-pointer hover:bg-zinc-900/50" : "cursor-default",
                              (f.status === "unchanged" || f.status === "ignored") && "opacity-60"
                            )}
                          >
                            <ChevronRight
                              className={cn(
                                "h-3 w-3 shrink-0 text-zinc-600 transition-transform",
                                isOpen && "rotate-90",
                                !canExpand && "invisible"
                              )}
                            />
                            <Badge variant={badge.variant} className="w-14 justify-center">
                              {badge.label}
                            </Badge>
                            {f.kind === "main" ? (
                              <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            ) : (
                              <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            )}
                            <span
                              className={cn(
                                "font-mono text-zinc-200",
                                f.status === "deleted" && "text-zinc-500 line-through"
                              )}
                            >
                              {f.path}
                            </span>
                            {f.disabled && <Badge variant="zinc">disabled</Badge>}
                            {f.parseError && (
                              <span title={f.parseError}>
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                              </span>
                            )}
                            <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-zinc-600">
                              {f.note || (f.addresses || []).join(", ")}
                            </span>
                            {canExpand && (
                              <span className="shrink-0 font-mono text-[10.5px] tabular">
                                <span className="text-emerald-400">+{f.diff.additions}</span>{" "}
                                <span className="text-red-400">−{f.diff.deletions}</span>
                              </span>
                            )}
                          </button>
                          {isOpen && (
                            <div className="border-t border-zinc-900 bg-zinc-950 p-2 animate-fade-in">
                              {f.parseError && (
                                <Callout tone="amber" className="mb-2">
                                  <span className="font-mono text-[11px]">{f.parseError}</span>
                                </Callout>
                              )}
                              <FileDiffList diffs={[f.diff]} />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {preview.skipped.length > 0 && (
                    <details className="text-[11px] text-zinc-500">
                      <summary className="cursor-pointer select-none hover:text-zinc-300">
                        {preview.skipped.length} entr{preview.skipped.length === 1 ? "y" : "ies"} skipped
                      </summary>
                      <ul className="mt-1 space-y-0.5 pl-4 font-mono text-[10.5px]">
                        {preview.skipped.map((s) => (
                          <li key={s.name}>
                            {s.name} <span className="text-zinc-600">— {s.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </DialogBody>
            <DialogFooter className="justify-between">
              <span className="text-[10.5px] text-zinc-500">
                Imports go into the draft only — review, validate and publish to apply them.
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={applying} onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant={preview?.deleted ? "danger" : "default"}
                  loading={applying}
                  disabled={!preview?.hasChanges || previewing}
                  onClick={handleApply}
                >
                  <Upload />
                  {applying
                    ? "Importing..."
                    : preview?.hasChanges
                      ? `Import ${changeCount} change${changeCount === 1 ? "" : "s"} to draft`
                      : "Nothing to import"}
                </Button>
              </div>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
