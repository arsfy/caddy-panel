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
        onNotify(err instanceof Error ? err.message : "执行 Caddy 校验失败", true)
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
      onNotify(`发布成功：已激活配置修订 #${rev.revisionNumber}`)
      setComment("")
      onOpenChange(false)
      onPublished()
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "RESTART_CONFIRMATION_REQUIRED") {
        if (err.validation) setReport(err.validation)
        onNotify("请勾选确认重启 Caddy 子进程后再发布", true)
      } else {
        onNotify(err instanceof Error ? err.message : "发布失败", true)
      }
    } finally {
      setPublishing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>校验与发布配置变更</DialogTitle>
          <DialogDescription>
            使用当前运行版本的 Caddy 执行 adapt 与 validate；普通变更经私有 Unix Socket 热加载 (/load)，原子提交快照。
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto py-2 pr-1">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              正在调用运行中的 Caddy 执行 adapt 和 validate 校验...
            </div>
          )}

          {!loading && report && (
            <>
              {report.valid ? (
                <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>
                      Caddy adapt & validate 校验通过
                      {report.caddyVersion ? ` (${report.caddyVersion})` : ""}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-300">
                    共 {report.diffs?.length || 0} 个文件变更
                  </span>
                </div>
              ) : (
                <div className="space-y-2 rounded-md border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200">
                  <div className="font-semibold">
                    配置校验未通过（阶段: {report.stage || "validate"}）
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
                            定位文件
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
                    检测到同一路径的日志滚动参数变更，需重启 Caddy 子进程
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
                    我已确认重启 Caddy 子进程以使新的日志滚动参数生效
                  </label>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-zinc-300">发布说明（备注）</label>
                <Input
                  placeholder="例如：更新 stream 跨域响应头与 noy1 API 上游"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">变更文件 Diff 预览</div>
                <FileDiffList diffs={report.diffs || []} />
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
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
                <Loader2 className="h-4 w-4 animate-spin" /> 发布中...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" /> 确认原子发布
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
      onNotify(err instanceof Error ? err.message : "加载版本详情失败", true)
    }
  }

  const handleRollback = async (revNum: number) => {
    setRollingBack(true)
    try {
      const created = await api.rollback(revNum, {
        comment: `从网页回滚至修订 #${revNum}`,
        confirmRestart,
      })
      onNotify(`已成功回滚至修订 #${revNum}（生成新活跃修订 #${created.revisionNumber}）`)
      setSelectedRev(null)
      await loadAll()
      onRolledBack()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "回滚失败", true)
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
              <div className="text-[11px] text-zinc-500">Caddy 进程状态</div>
              <div className="mt-1 flex items-center gap-2 text-xs font-semibold">
                <Badge variant={runtime.supervisor?.running ? "emerald" : "red"}>
                  {runtime.supervisor?.running
                    ? `运行中 (PID ${runtime.supervisor.pid})`
                    : "未连接/已停止"}
                </Badge>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">当前生效修订</div>
              <div className="mt-1 font-mono text-xs text-zinc-100">
                #{runtime.activeRevision?.revisionNumber ?? "—"} ·{" "}
                {runtime.activeRevision?.source || ""}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">Admin 私有 Socket</div>
              <div className="mt-1 truncate font-mono text-xs text-zinc-300">
                {runtime.supervisor?.adminSocket || "unix//run/caddy/admin.sock"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">全局互斥操作锁</div>
              <div className="mt-1 text-xs">
                {runtime.operationLock?.locked ? (
                  <Badge variant="amber">锁定中 ({runtime.operationLock.operation})</Badge>
                ) : (
                  <Badge variant="zinc">空闲</Badge>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Revisions History */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">配置快照历史与回滚</h2>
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
                      修订 #{r.revisionNumber}
                    </span>
                    {r.isActive && <Badge variant="emerald">当前生效</Badge>}
                    <Badge variant="zinc">{r.source}</Badge>
                    {r.restarted && <Badge variant="amber">子进程重启</Badge>}
                    <span className="text-xs text-zinc-300">{r.comment}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    操作人: {r.createdBy} · 时间: {formatTime(r.createdAt)}
                    {r.caddyVersion ? ` · Caddy ${r.caddyVersion}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => inspectRevision(r.revisionNumber)}
                  >
                    查看快照与 Diff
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
              Caddy 子进程最近输出日志
            </h3>
            <pre className="max-h-[200px] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-5 text-zinc-400 whitespace-pre-wrap">
              {runtime.supervisor.recentLogs.join("\n")}
            </pre>
          </section>
        )}

        {/* Audit Logs */}
        <section className="space-y-3 border-t border-zinc-800 pt-6">
          <h2 className="text-sm font-semibold text-zinc-100">操作审计记录</h2>
          <div className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-900/60 text-[11px] text-zinc-400">
                <tr>
                  <th className="px-3 py-2">时间</th>
                  <th className="px-3 py-2">动作</th>
                  <th className="px-3 py-2">对象</th>
                  <th className="px-3 py-2">状态</th>
                  <th className="px-3 py-2">说明</th>
                  <th className="px-3 py-2">管理员 / IP</th>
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
            <DialogTitle>配置快照详情：修订 #{selectedRev}</DialogTitle>
            <DialogDescription>
              对比当前生效配置与目标历史版本的差异，确认无误后可原子回滚。
            </DialogDescription>
          </DialogHeader>

          {revDetail && (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto py-2">
              {revDetail.requiresRestart && (
                <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <div className="font-semibold">
                    回滚此版本涉及同一日志路径的滚动参数变化，需重启 Caddy 子进程
                  </div>
                  <label className="flex items-center gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmRestart}
                      onChange={(e) => setConfirmRestart(e.target.checked)}
                    />
                    确认在回滚时重启 Caddy 子进程
                  </label>
                </div>
              )}
              <FileDiffList diffs={revDetail.diffsFromActive || []} />
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
            <Button variant="outline" onClick={() => setSelectedRev(null)}>
              关闭
            </Button>
            {revDetail && !revDetail.revision.isActive && (
              <Button
                disabled={
                  rollingBack || (revDetail.requiresRestart && !confirmRestart)
                }
                onClick={() => handleRollback(revDetail.revision.revisionNumber)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {rollingBack ? "回滚中..." : `回滚至修订 #${revDetail.revision.revisionNumber}`}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
