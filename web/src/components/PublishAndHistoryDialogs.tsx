import { useEffect, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  RotateCcw,
  UploadCloud,
} from "lucide-react"
import { api, ApiClientError } from "@/lib/api"
import type {
  AuditLogItem,
  DraftOverview,
  FileDiff,
  LogRollChange,
  RevisionItem,
  RuntimeStatus,
  ValidationReport,
} from "@/lib/types"
import { formatTime } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import { FileDiffList } from "./DiffView"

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
  const [comment, setComment] = useState("")
  const [confirmRestart, setConfirmRestart] = useState(false)

  useEffect(() => {
    if (!open) return
    setConfirmRestart(false)
    setLoading(true)
    api
      .validateDraft()
      .then((res) => setReport(res))
      .catch((err) =>
        onNotify(err instanceof Error ? err.message : "Failed to run Caddy validation", true)
      )
      .finally(() => setLoading(false))
  }, [open])

  const handlePublish = async () => {
    if (!draft) return
    setPublishing(true)
    try {
      const rev = await api.publish({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        comment,
        confirmRestart,
      })
      onNotify(`Published successfully: Activated configuration revision #${rev.revisionNumber}`)
      setComment("")
      onOpenChange(false)
      onPublished()
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "RESTART_CONFIRMATION_REQUIRED") {
        if (err.validation) setReport(err.validation)
        onNotify("Please check the box to confirm restarting the Caddy subprocess before publishing", true)
      } else {
        onNotify(err instanceof Error ? err.message : "Publish failed", true)
      }
    } finally {
      setPublishing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Validate & Publish Configuration</DialogTitle>
          <DialogDescription>
            Runs adapt and validate using the active Caddy binary; standard changes hot-reload over the private Unix socket (/load) and commit an atomic snapshot.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto py-2 pr-1">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              Running Caddy adapt and validate checks...
            </div>
          )}

          {!loading && report && (
            <>
              {report.valid ? (
                <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>
                      Caddy adapt & validate passed
                      {report.caddyVersion ? ` (${report.caddyVersion})` : ""}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-300">
                    {report.diffs?.length || 0} file(s) changed
                  </span>
                </div>
              ) : (
                <div className="space-y-2 rounded-md border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200">
                  <div className="font-semibold">
                    Configuration validation failed (stage: {report.stage || "validate"})
                  </div>
                  <div className="space-y-1.5">
                    {(report.diagnostics || []).map((d, idx) => (
                      <div
                        key={idx}
                        className="flex items-start justify-between gap-2 rounded bg-zinc-950/70 p-2 font-mono text-[11px]"
                      >
                        <div>
                          {d.file && (
                            <span className="text-amber-300">
                              {d.file}
                              {d.line ? `:${d.line}` : ""}{" "}
                            </span>
                          )}
                          <span>{d.message}</span>
                        </div>
                        {d.file && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              onOpenChange(false)
                              onJumpToFile(d.file!)
                            }}
                          >
                            Open File
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {report.requiresRestart && (
                <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
                  <div className="flex items-center gap-2 font-semibold text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Log rotation parameters changed for an existing log file path; Caddy subprocess restart required
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-amber-200/90">
                    {(report.logRollChanges || []).slice(0, 6).map((c) => (
                      <div key={c.filename}>
                        {c.filename}: [{c.oldSummary}] → [{c.newSummary}]
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 pt-1 font-medium text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmRestart}
                      onChange={(e) => setConfirmRestart(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    I confirm restarting the Caddy subprocess to apply the updated log rotation parameters
                  </label>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-zinc-300">Release Comment (Optional)</label>
                <Input
                  placeholder="e.g. Update stream CORS headers and noy1 API upstream"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Changed Files Diff Preview</div>
                <FileDiffList diffs={report.diffs || []} />
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={
              loading ||
              publishing ||
              !report?.valid ||
              (report.requiresRestart && !confirmRestart)
            }
            onClick={handlePublish}
          >
            {publishing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Publishing...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" /> Publish Atomically
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function HistoryAndAuditPage({
  onRolledBack,
  onNotify,
}: {
  onRolledBack: () => void
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [revisions, setRevisions] = useState<RevisionItem[]>([])
  const [selectedRev, setSelectedRev] = useState<number | null>(null)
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

  const loadAll = async () => {
    try {
      const [revRes, logRes, rtRes] = await Promise.all([
        api.listRevisions(),
        api.listAuditLogs(),
        api.runtimeStatus(),
      ])
      setRevisions(revRes.revisions || [])
      setAuditLogs(logRes.logs || [])
      setRuntime(rtRes)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  const inspectRevision = async (revNum: number) => {
    setSelectedRev(revNum)
    setConfirmRestart(false)
    try {
      const det = await api.getRevision(revNum)
      setRevDetail(det)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load revision details", true)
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

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl space-y-8">
        {/* Runtime Summary Strip */}
        {runtime && (
          <section className="grid grid-cols-1 gap-3 rounded-md border border-zinc-800 bg-zinc-950 p-4 sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-zinc-500">Caddy Process Status</div>
              <div className="mt-1 flex items-center gap-2 text-xs font-semibold">
                <Badge variant={runtime.supervisor?.running ? "emerald" : "red"}>
                  {runtime.supervisor?.running
                    ? `Running (PID ${runtime.supervisor.pid})`
                    : "Disconnected / Stopped"}
                </Badge>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">Active Revision</div>
              <div className="mt-1 font-mono text-xs text-zinc-100">
                #{runtime.activeRevision?.revisionNumber ?? "—"} ·{" "}
                {runtime.activeRevision?.source || ""}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">Private Admin Socket</div>
              <div className="mt-1 truncate font-mono text-xs text-zinc-300">
                {runtime.supervisor?.adminSocket || "unix//run/caddy/admin.sock"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">Global Operation Lock</div>
              <div className="mt-1 text-xs">
                {runtime.operationLock?.locked ? (
                  <Badge variant="amber">Locked ({runtime.operationLock.operation})</Badge>
                ) : (
                  <Badge variant="zinc">Idle</Badge>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Revisions History */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">Configuration Revision History & Rollback</h2>
          </div>

          <div className="divide-y divide-zinc-800 rounded-md border border-zinc-800 bg-zinc-950">
            {revisions.map((r) => (
              <div
                key={r.revisionNumber}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-zinc-100">
                      Revision #{r.revisionNumber}
                    </span>
                    {r.isActive && <Badge variant="emerald">Active</Badge>}
                    <Badge variant="zinc">{r.source}</Badge>
                    {r.restarted && <Badge variant="amber">Subprocess Restarted</Badge>}
                    <span className="text-xs text-zinc-300">{r.comment}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Author: {r.createdBy} · Time: {formatTime(r.createdAt)}
                    {r.caddyVersion ? ` · Caddy ${r.caddyVersion}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => inspectRevision(r.revisionNumber)}
                  >
                    Inspect & Diff
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Recent Caddy Logs */}
        {runtime?.supervisor?.recentLogs && runtime.supervisor.recentLogs.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Recent Caddy Subprocess Logs
            </h3>
            <pre className="max-h-[200px] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-5 text-zinc-400 whitespace-pre-wrap">
              {runtime.supervisor.recentLogs.join("\n")}
            </pre>
          </section>
        )}

        {/* Audit Logs */}
        <section className="space-y-3 border-t border-zinc-800 pt-6">
          <h2 className="text-sm font-semibold text-zinc-100">Audit Log</h2>
          <div className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-900/60 text-[11px] text-zinc-400">
                <tr>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Target</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Summary</th>
                  <th className="px-3 py-2">Actor / IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {auditLogs.map((l) => (
                  <tr key={l.id} className="hover:bg-zinc-900/30">
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-zinc-400">
                      {formatTime(l.createdAt)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-zinc-200">{l.action}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">{l.target}</td>
                    <td className="px-3 py-2">
                      <Badge
                        variant={
                          l.status === "success"
                            ? "emerald"
                            : l.status === "conflict"
                              ? "amber"
                              : "red"
                        }
                      >
                        {l.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-zinc-300">{l.summary}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-zinc-500">
                      {l.actor} ({l.ipAddress})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Revision Detail & Rollback Dialog */}
      <Dialog
        open={selectedRev !== null}
        onOpenChange={(o) => !o && setSelectedRev(null)}
      >
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>Snapshot Details: Revision #{selectedRev}</DialogTitle>
            <DialogDescription>
              Compare the active configuration against this historical revision and roll back atomically if desired.
            </DialogDescription>
          </DialogHeader>

          {revDetail && (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto py-2">
              {revDetail.requiresRestart && (
                <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <div className="font-semibold">
                    Rolling back to this revision changes log rotation parameters for an existing log file path and requires restarting the Caddy subprocess
                  </div>
                  <label className="flex items-center gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmRestart}
                      onChange={(e) => setConfirmRestart(e.target.checked)}
                    />
                    Confirm restarting the Caddy subprocess during rollback
                  </label>
                </div>
              )}
              <FileDiffList diffs={revDetail.diffsFromActive || []} />
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
            <Button variant="outline" onClick={() => setSelectedRev(null)}>
              Close
            </Button>
            {revDetail && !revDetail.revision.isActive && (
              <Button
                disabled={
                  rollingBack || (revDetail.requiresRestart && !confirmRestart)
                }
                onClick={() => handleRollback(revDetail.revision.revisionNumber)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {rollingBack ? "Rolling back..." : `Roll Back to Revision #${revDetail.revision.revisionNumber}`}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
