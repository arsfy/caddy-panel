import {
  Circle,
  ExternalLink,
  FileWarning,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  UploadCloud,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Badge,
  Callout,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Kbd,
  LoadingState,
  ProgressBar,
  Segmented,
  SkeletonRows,
  Stat,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
} from "@/components/ui/primitives"
import { ApiClientError, api } from "@/lib/api"
import type {
  AuditLogItem,
  DraftOverview,
  FileDiff,
  LogRollChange,
  RevisionItem,
  RuntimeStatus,
  ValidationReport,
} from "@/lib/types"
import { cn, formatDuration, formatRelative, formatTime, modKey } from "@/lib/utils"
import { FileDiffList } from "./DiffView"

/* ------------------------------------------------------------------ */
/* Publish dialog                                                     */
/* ------------------------------------------------------------------ */

function Step({ n, label, state }: { n: number; label: string; state: "done" | "active" | "pending" | "error" }) {
  return (
    <div className="flex items-center gap-1.5">
      <span
        className={cn(
          "flex h-4 w-4 items-center justify-center rounded-full text-[9.5px] font-bold transition-colors",
          state === "done" && "bg-emerald-500 text-zinc-950",
          state === "active" && "bg-zinc-100 text-zinc-950",
          state === "pending" && "border border-zinc-700 text-zinc-500",
          state === "error" && "bg-red-500 text-white"
        )}
      >
        {state === "done" ? "✓" : state === "error" ? "!" : n}
      </span>
      <span
        className={cn(
          "text-[11px] font-medium",
          state === "pending" ? "text-zinc-500" : state === "error" ? "text-red-300" : "text-zinc-200"
        )}
      >
        {label}
      </span>
    </div>
  )
}

export function PublishDialog({
  open,
  onOpenChange,
  draft,
  onPublished,
  onJumpToFile,
  onNotify,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  draft: DraftOverview | null
  onPublished: () => void
  onJumpToFile: (path: string) => void
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [loading, setLoading] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [report, setReport] = useState<ValidationReport | null>(null)
  const [validateError, setValidateError] = useState("")
  const [comment, setComment] = useState("")
  const [confirmRestart, setConfirmRestart] = useState(false)

  const runValidation = () => {
    setConfirmRestart(false)
    setLoading(true)
    setValidateError("")
    setReport(null)
    api
      .validateDraft()
      .then((res) => setReport(res))
      .catch((err) => {
        const msg = err instanceof Error ? err.message : "Failed to run Caddy validation"
        setValidateError(msg)
        onNotify(msg, true)
      })
      .finally(() => setLoading(false))
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: validate once each time the dialog opens
  useEffect(() => {
    if (open) runValidation()
  }, [open])

  const canPublish = !loading && !publishing && !!report?.valid && !(report.requiresRestart && !confirmRestart)

  const handlePublish = async () => {
    if (!draft || !canPublish) return
    setPublishing(true)
    try {
      const rev = await api.publish({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        comment,
        confirmRestart,
      })
      onNotify(`Published successfully: activated configuration revision #${rev.revisionNumber}`)
      setComment("")
      onOpenChange(false)
      onPublished()
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "RESTART_CONFIRMATION_REQUIRED") {
        if (err.validation) setReport(err.validation)
        onNotify("Please confirm restarting the Caddy subprocess before publishing", true)
      } else {
        onNotify(err instanceof Error ? err.message : "Publish failed", true)
      }
    } finally {
      setPublishing(false)
    }
  }

  const validateState = loading ? "active" : report?.valid ? "done" : report || validateError ? "error" : "pending"
  const reviewState = report?.valid ? (publishing ? "done" : "active") : "pending"
  const publishState = publishing ? "active" : "pending"

  return (
    <Dialog open={open} onOpenChange={(o) => !publishing && onOpenChange(o)}>
      <DialogContent className="max-w-5xl">
        <DialogHeader tone="emerald">
          <DialogTitle>Validate & publish configuration</DialogTitle>
          <DialogDescription>
            Runs <code className="text-zinc-300">adapt</code> + <code className="text-zinc-300">validate</code> with the
            active Caddy binary, then hot-reloads over the private admin socket and commits an atomic snapshot.
          </DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 items-center gap-3 border-b border-zinc-800/80 bg-zinc-900/30 px-4 py-2">
          <Step n={1} label="Validate" state={validateState} />
          <span className="h-px w-8 bg-zinc-800" />
          <Step n={2} label="Review changes" state={reviewState} />
          <span className="h-px w-8 bg-zinc-800" />
          <Step n={3} label="Publish" state={publishState} />
          <div className="ml-auto flex items-center gap-2 font-mono text-[10.5px] text-zinc-500">
            base #{draft?.baseRevision ?? "—"} · draft v{draft?.draftVersion ?? "—"}
            <Button size="xs" variant="ghost" disabled={loading || publishing} onClick={runValidation}>
              <RefreshCw className={cn(loading && "animate-spin")} /> Re-validate
            </Button>
          </div>
        </div>
        <ProgressBar active={loading || publishing} />

        <DialogBody className="space-y-3">
          {loading && (
            <div className="space-y-3 py-6">
              <LoadingState label="Running Caddy adapt & validate checks..." className="min-h-0" />
              <div className="mx-auto w-64 space-y-1.5 text-[11px] text-zinc-500">
                {["Rendering draft Caddyfile tree", "caddy adapt → JSON", "caddy validate", "Computing file diffs"].map(
                  (s, i) => (
                    <div
                      key={s}
                      className="flex items-center gap-2 animate-slide-up"
                      style={{ animationDelay: `${i * 120}ms` }}
                    >
                      <Circle className="h-2.5 w-2.5" /> {s}
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {!loading && validateError && !report && (
            <Callout tone="red" title="Validation request failed">
              {validateError}
            </Callout>
          )}

          {!loading && report && (
            <div className="space-y-3 animate-fade-in">
              {report.valid ? (
                <Callout
                  tone="emerald"
                  title={`Caddy adapt & validate passed${report.caddyVersion ? ` · ${report.caddyVersion}` : ""}`}
                  action={
                    <span className="font-mono text-[11px] text-emerald-300 tabular">
                      {report.diffs?.length || 0} file(s) changed
                    </span>
                  }
                />
              ) : (
                <Callout tone="red" title={`Validation failed at stage: ${report.stage || "validate"}`}>
                  <div className="mt-1.5 space-y-1">
                    {(report.diagnostics || []).map((d, idx) => (
                      <div
                        key={idx}
                        className="flex items-start justify-between gap-2 rounded border border-red-500/15 bg-zinc-950/70 px-2 py-1.5 font-mono text-[11px]"
                      >
                        <div className="min-w-0 break-words">
                          {d.file && (
                            <span className="text-amber-300">
                              {d.file}
                              {d.line ? `:${d.line}` : ""}{" "}
                            </span>
                          )}
                          <span className="text-red-100">{d.message}</span>
                        </div>
                        {d.file && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              if (!d.file) return
                              onOpenChange(false)
                              onJumpToFile(d.file)
                            }}
                          >
                            <ExternalLink /> Open
                          </Button>
                        )}
                      </div>
                    ))}
                    {(!report.diagnostics || report.diagnostics.length === 0) && report.rawOutput && (
                      <pre className="max-h-40 overflow-auto rounded bg-zinc-950/70 p-2 font-mono text-[11px] whitespace-pre-wrap">
                        {report.rawOutput}
                      </pre>
                    )}
                  </div>
                </Callout>
              )}

              {report.requiresRestart && (
                <Callout tone="amber" title="Caddy subprocess restart required">
                  Log rotation parameters changed for an existing log file path.
                  <div className="mt-1.5 space-y-0.5 font-mono text-[11px] text-amber-200/90">
                    {(report.logRollChanges || []).slice(0, 6).map((c) => (
                      <div key={c.filename}>
                        {c.filename}: [{c.oldSummary}] → [{c.newSummary}]
                      </div>
                    ))}
                  </div>
                  <label className="mt-2 flex items-center gap-2 font-medium text-amber-100 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmRestart}
                      onChange={(e) => setConfirmRestart(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-400"
                    />
                    I confirm restarting the Caddy subprocess to apply the updated log rotation parameters
                  </label>
                </Callout>
              )}

              <FileDiffList diffs={report.diffs || []} />
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Input
              className="max-w-md"
              placeholder="Release comment (optional) — e.g. update CORS headers for stream"
              value={comment}
              disabled={!report?.valid}
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void handlePublish()
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={publishing} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!canPublish} loading={publishing} onClick={handlePublish}>
              <UploadCloud />
              {publishing ? "Publishing..." : "Publish atomically"}
              {!publishing && (
                <Kbd className="ml-0.5 border-emerald-700/50 bg-emerald-600/40 text-emerald-950">{modKey}↵</Kbd>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ */
/* History & audit page                                               */
/* ------------------------------------------------------------------ */

function auditVariant(status: string) {
  return status === "success" ? "emerald" : status === "conflict" ? "amber" : "red"
}

export function HistoryAndAuditPage({
  onRolledBack,
  onNotify,
}: {
  onRolledBack: () => void
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [revisions, setRevisions] = useState<RevisionItem[]>([])
  const [selectedRev, setSelectedRev] = useState<number | null>(null)
  const [revLoading, setRevLoading] = useState(false)
  const [revDetail, setRevDetail] = useState<{
    revision: RevisionItem
    diffsFromActive: FileDiff[]
    hasChanges: boolean
    requiresRestart: boolean
    logRollChanges?: LogRollChange[]
  } | null>(null)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [rollingBack, setRollingBack] = useState(false)
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([])
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [tab, setTab] = useState("revisions")
  const [auditQuery, setAuditQuery] = useState("")
  const [auditStatus, setAuditStatus] = useState<"all" | "success" | "failed">("all")

  const loadAll = async (manual = false) => {
    if (manual) setRefreshing(true)
    try {
      const [revRes, logRes, rtRes] = await Promise.all([api.listRevisions(), api.listAuditLogs(), api.runtimeStatus()])
      setRevisions(revRes.revisions || [])
      setAuditLogs(logRes.logs || [])
      setRuntime(rtRes)
    } catch (err) {
      if (manual) onNotify(err instanceof Error ? err.message : "Failed to load history", true)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: initial load on mount only
  useEffect(() => {
    void loadAll()
  }, [])

  const inspectRevision = async (revNum: number) => {
    setSelectedRev(revNum)
    setConfirmRestart(false)
    setRevDetail(null)
    setRevLoading(true)
    try {
      setRevDetail(await api.getRevision(revNum))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load revision details", true)
    } finally {
      setRevLoading(false)
    }
  }

  const handleRollback = async (revNum: number) => {
    setRollingBack(true)
    try {
      const created = await api.rollback(revNum, {
        comment: `Rolled back to revision #${revNum} from web panel`,
        confirmRestart,
      })
      onNotify(`Rolled back to revision #${revNum} (created active revision #${created.revisionNumber})`)
      setSelectedRev(null)
      await loadAll()
      onRolledBack()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Rollback failed", true)
    } finally {
      setRollingBack(false)
    }
  }

  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase()
    return auditLogs.filter((l) => {
      if (auditStatus === "success" && l.status !== "success") return false
      if (auditStatus === "failed" && l.status === "success") return false
      if (!q) return true
      return [l.action, l.target, l.summary, l.actor, l.ipAddress].some((v) => (v || "").toLowerCase().includes(q))
    })
  }, [auditLogs, auditQuery, auditStatus])

  const sv = runtime?.supervisor
  const recentLogs = sv?.recentLogs || []

  return (
    <div className="flex h-full flex-col animate-fade-in">
      {/* Page header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2">
        <div>
          <h1 className="text-[13px] font-semibold text-zinc-50">History & Audit</h1>
          <p className="text-[10.5px] text-zinc-500">Configuration revisions, rollbacks and operator activity</p>
        </div>
        <Button size="sm" variant="outline" loading={refreshing} onClick={() => loadAll(true)}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      <ProgressBar active={refreshing} />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1400px] space-y-3 p-4">
          {/* Runtime strip */}
          <div className="grid grid-cols-2 divide-x divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/25 md:grid-cols-5 md:divide-y-0">
            <Stat
              icon={Server}
              label="Caddy process"
              loading={loading}
              value={
                <span className="flex items-center gap-1.5 text-[13px]">
                  <StatusDot tone={sv?.running ? "emerald" : "red"} pulse={sv?.running} />
                  {sv?.running ? "Running" : "Stopped"}
                </span>
              }
              sub={
                sv?.running
                  ? `PID ${sv.pid} · up ${formatDuration(sv.uptimeSeconds)}`
                  : runtime?.supervisorError || "Supervisor unreachable"
              }
            />
            <Stat
              icon={History}
              label="Active revision"
              loading={loading}
              value={<span className="font-mono">#{runtime?.activeRevision?.revisionNumber ?? "—"}</span>}
              sub={
                runtime?.activeRevision
                  ? `${runtime.activeRevision.source} · ${formatRelative(runtime.activeRevision.createdAt)}`
                  : undefined
              }
            />
            <Stat
              icon={ScrollText}
              label="Revisions"
              loading={loading}
              value={revisions.length}
              sub={`${auditLogs.length} audit events`}
            />
            <Stat
              icon={Terminal}
              label="Admin socket"
              loading={loading}
              value={<span className="font-mono text-[11.5px]">{sv?.adminSocket || "unix//run/caddy/admin.sock"}</span>}
            />
            <Stat
              icon={Lock}
              label="Operation lock"
              loading={loading}
              value={
                runtime?.operationLock?.locked ? (
                  <Badge variant="amber" dot>
                    {runtime.operationLock.operation}
                  </Badge>
                ) : (
                  <Badge variant="zinc">Idle</Badge>
                )
              }
              sub={runtime?.operationLock?.locked ? `by ${runtime.operationLock.actor}` : undefined}
            />
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto min-h-8 overflow-x-auto [scrollbar-width:thin]">
              <TabsTrigger value="revisions" className="shrink-0">
                <History /> Revisions <span className="text-zinc-600 tabular">{revisions.length}</span>
              </TabsTrigger>
              <TabsTrigger value="audit" className="shrink-0">
                <ShieldCheck /> Audit log <span className="text-zinc-600 tabular">{auditLogs.length}</span>
              </TabsTrigger>
              <TabsTrigger value="logs" className="shrink-0">
                <Terminal /> Process logs <span className="text-zinc-600 tabular">{recentLogs.length}</span>
              </TabsTrigger>
            </TabsList>

            {/* Revisions */}
            <TabsContent value="revisions" className="pt-3 animate-fade-in">
              <div className="overflow-hidden rounded-lg border border-zinc-800">
                {loading ? (
                  <SkeletonRows rows={6} dense />
                ) : revisions.length === 0 ? (
                  <EmptyState
                    icon={History}
                    title="No revisions yet"
                    description="Publish the draft to create the first revision."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[860px] text-left text-xs">
                      <thead className="border-b border-zinc-800 bg-zinc-900/50 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        <tr>
                          <th className="w-20 px-3 py-2">Rev</th>
                          <th className="w-24 px-3 py-2">Source</th>
                          <th className="px-3 py-2">Comment</th>
                          <th className="w-28 px-3 py-2">Caddy</th>
                          <th className="w-24 px-3 py-2">Author</th>
                          <th className="w-28 px-3 py-2">Created</th>
                          <th className="w-24 px-3 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {revisions.map((r) => (
                          <tr
                            key={r.revisionNumber}
                            onClick={() => inspectRevision(r.revisionNumber)}
                            className={cn(
                              "group cursor-pointer transition-colors hover:bg-zinc-900/50",
                              r.isActive && "bg-emerald-500/[0.03]"
                            )}
                          >
                            <td className="px-3 py-1.5">
                              <div className="flex items-center gap-1.5 font-mono font-semibold text-zinc-100">
                                {r.isActive && <StatusDot tone="emerald" pulse />}#{r.revisionNumber}
                              </div>
                            </td>
                            <td className="px-3 py-1.5">
                              <div className="flex items-center gap-1">
                                <Badge variant={r.source === "rollback" ? "violet" : "zinc"}>{r.source}</Badge>
                              </div>
                            </td>
                            <td className="max-w-0 px-3 py-1.5">
                              <div className="flex items-center gap-1.5">
                                {r.isActive && <Badge variant="emerald">Active</Badge>}
                                {r.restarted && <Badge variant="amber">Restarted</Badge>}
                                <span className="truncate text-zinc-300">
                                  {r.comment || <span className="text-zinc-600">—</span>}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-1.5 font-mono text-[11px] text-zinc-400">{r.caddyVersion || "—"}</td>
                            <td className="px-3 py-1.5 text-zinc-400">{r.createdBy}</td>
                            <td className="px-3 py-1.5 text-zinc-400">
                              <Tooltip content={formatTime(r.createdAt)}>
                                <span className="tabular">{formatRelative(r.createdAt)}</span>
                              </Tooltip>
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              <Button
                                variant="ghost"
                                size="xs"
                                className="opacity-60 group-hover:opacity-100"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void inspectRevision(r.revisionNumber)
                                }}
                              >
                                Inspect
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </TabsContent>

            {/* Audit */}
            <TabsContent value="audit" className="space-y-2 pt-3 animate-fade-in">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-72">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <Input
                    className="pl-7"
                    placeholder="Filter action, target, actor, IP..."
                    value={auditQuery}
                    onChange={(e) => setAuditQuery(e.target.value)}
                  />
                </div>
                <Segmented
                  value={auditStatus}
                  onChange={setAuditStatus}
                  options={[
                    { value: "all", label: "All" },
                    { value: "success", label: "Success" },
                    { value: "failed", label: "Failed / conflict" },
                  ]}
                />
                <span className="ml-auto text-[11px] text-zinc-500 tabular">
                  {filteredAudit.length} / {auditLogs.length} events
                </span>
              </div>
              <div className="overflow-hidden rounded-lg border border-zinc-800">
                {loading ? (
                  <SkeletonRows rows={8} dense />
                ) : filteredAudit.length === 0 ? (
                  <EmptyState icon={ShieldCheck} title="No matching audit events" />
                ) : (
                  <div className="max-h-[calc(100vh-300px)] overflow-auto">
                    <table className="w-full min-w-[900px] text-left text-xs">
                      <thead className="sticky top-0 z-[1] border-b border-zinc-800 bg-zinc-900 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        <tr>
                          <th className="w-40 px-3 py-2">Time</th>
                          <th className="w-40 px-3 py-2">Action</th>
                          <th className="w-48 px-3 py-2">Target</th>
                          <th className="w-24 px-3 py-2">Status</th>
                          <th className="px-3 py-2">Summary</th>
                          <th className="w-44 px-3 py-2">Actor / IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {filteredAudit.map((l) => (
                          <tr key={l.id} className="transition-colors hover:bg-zinc-900/40">
                            <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-zinc-500 tabular">
                              {formatTime(l.createdAt)}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-[11px] text-zinc-200">{l.action}</td>
                            <td
                              className="max-w-0 truncate px-3 py-1.5 font-mono text-[11px] text-zinc-400"
                              title={l.target}
                            >
                              {l.target}
                            </td>
                            <td className="px-3 py-1.5">
                              <Badge variant={auditVariant(l.status)} dot>
                                {l.status}
                              </Badge>
                            </td>
                            <td className="max-w-0 truncate px-3 py-1.5 text-zinc-300" title={l.summary}>
                              {l.summary}
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-zinc-500">
                              <span className="text-zinc-300">{l.actor}</span> · {l.ipAddress}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </TabsContent>

            {/* Process logs */}
            <TabsContent value="logs" className="pt-3 animate-fade-in">
              <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
                <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900/50 px-3 py-1.5 text-[11px] text-zinc-400">
                  <Terminal className="h-3.5 w-3.5" /> Recent Caddy subprocess output
                  {sv?.lastError && (
                    <Badge variant="red" className="ml-auto">
                      last error: {sv.lastError}
                    </Badge>
                  )}
                </div>
                {loading ? (
                  <SkeletonRows rows={5} dense />
                ) : recentLogs.length === 0 ? (
                  <EmptyState icon={Terminal} title="No recent log lines" />
                ) : (
                  <pre className="max-h-[calc(100vh-300px)] overflow-auto p-3 font-mono text-[11px] leading-[18px] text-zinc-400 whitespace-pre-wrap">
                    {recentLogs.map((line, i) => (
                      <div
                        key={i}
                        className={cn(
                          /error|fail|panic/i.test(line) && "text-red-300",
                          /warn/i.test(line) && "text-amber-300"
                        )}
                      >
                        <span className="mr-3 select-none text-zinc-700 tabular">{String(i + 1).padStart(3, " ")}</span>
                        {line}
                      </div>
                    ))}
                  </pre>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      {/* Revision detail & rollback */}
      <Dialog open={selectedRev !== null} onOpenChange={(o) => !o && !rollingBack && setSelectedRev(null)}>
        <DialogContent className="max-w-5xl">
          <DialogHeader icon={History}>
            <DialogTitle className="flex items-center gap-2">
              Revision #{selectedRev}
              {revDetail?.revision.isActive && <Badge variant="emerald">Active</Badge>}
            </DialogTitle>
            <DialogDescription>
              {revDetail ? (
                <>
                  {revDetail.revision.source} by {revDetail.revision.createdBy} ·{" "}
                  {formatTime(revDetail.revision.createdAt)}
                  {revDetail.revision.comment ? ` · “${revDetail.revision.comment}”` : ""}
                </>
              ) : (
                "Compare this historical revision against the active configuration and roll back atomically."
              )}
            </DialogDescription>
          </DialogHeader>
          <ProgressBar active={revLoading || rollingBack} />

          <DialogBody className="space-y-3">
            {revLoading && <LoadingState label="Loading revision snapshot..." className="py-10" />}
            {!revLoading && revDetail && (
              <div className="space-y-3 animate-fade-in">
                {revDetail.requiresRestart && (
                  <Callout tone="amber" title="Rollback requires restarting the Caddy subprocess">
                    This revision changes log rotation parameters for an existing log file path.
                    <label className="mt-1.5 flex items-center gap-2 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmRestart}
                        onChange={(e) => setConfirmRestart(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-400"
                      />
                      Confirm restarting the Caddy subprocess during rollback
                    </label>
                  </Callout>
                )}
                <FileDiffList
                  diffs={revDetail.diffsFromActive || []}
                  emptyLabel="This revision is identical to the active configuration"
                />
              </div>
            )}
            {!revLoading && !revDetail && <EmptyState icon={FileWarning} title="Revision details unavailable" />}
          </DialogBody>

          <DialogFooter>
            <Button variant="outline" size="sm" disabled={rollingBack} onClick={() => setSelectedRev(null)}>
              Close
            </Button>
            {revDetail && !revDetail.revision.isActive && (
              <Button
                size="sm"
                disabled={revDetail.requiresRestart && !confirmRestart}
                loading={rollingBack}
                onClick={() => handleRollback(revDetail.revision.revisionNumber)}
              >
                <RotateCcw />
                {rollingBack ? "Rolling back..." : `Roll back to #${revDetail.revision.revisionNumber}`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
