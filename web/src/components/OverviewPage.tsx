import {
  Activity,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Cpu,
  FileText,
  GitBranch,
  Globe,
  History,
  Lock,
  Server,
  UploadCloud,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge, Callout, EmptyState, Panel, SkeletonRows, Stat, StatusDot, Tooltip } from "@/components/ui/primitives"
import { api } from "@/lib/api"
import type { AuditLogItem, DraftOverview, RevisionItem, RuntimeStatus } from "@/lib/types"
import { cn, formatDuration, formatRelative, formatTime } from "@/lib/utils"

export function OverviewPage({
  draft,
  runtime,
  onOpenSite,
  onOpenGlobal,
  onNavigate,
  onPublish,
}: {
  draft: DraftOverview | null
  runtime: RuntimeStatus | null
  onOpenSite: (path: string) => void
  onOpenGlobal: () => void
  onNavigate: (nav: "sites" | "plugins" | "history") => void
  onPublish: () => void
}) {
  const [revisions, setRevisions] = useState<RevisionItem[] | null>(null)
  const [audit, setAudit] = useState<AuditLogItem[] | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch whenever the active revision changes (publish / rollback)
  useEffect(() => {
    api
      .listRevisions()
      .then((r) => setRevisions(r.revisions || []))
      .catch(() => setRevisions([]))
    api
      .listAuditLogs()
      .then((r) => setAudit(r.logs || []))
      .catch(() => setAudit([]))
  }, [draft?.activeRevision])

  const sites = draft?.sites || []
  const enabled = sites.filter((s) => !s.disabled).length
  const disabled = sites.length - enabled
  const changed = sites.filter((s) => s.modified || s.isNew)
  const deleted = draft?.deletedPaths || []
  const pendingCount = changed.length + deleted.length + (draft?.mainModified ? 1 : 0)
  const addrCount = sites.reduce((n, s) => n + (s.addresses?.length || 0), 0)
  const sv = runtime?.supervisor
  const loading = !draft

  let plugins = 0
  try {
    plugins = JSON.parse(runtime?.activeBinary?.pluginsJson || "[]").length
  } catch {
    plugins = 0
  }
  const thirdPartyModules = (sv?.modules || []).filter((m) => !m.standard).length

  return (
    <div className="h-full overflow-y-auto animate-fade-in">
      <div className="mx-auto max-w-[1400px] space-y-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <div>
            <h1 className="text-[15px] font-semibold text-zinc-50">Overview</h1>
            <p className="text-[11px] text-zinc-500">Live state of the Caddy control plane and the working draft</p>
          </div>
          {draft?.updatedAt && (
            <span className="min-w-0 wrap-anywhere text-[11px] text-zinc-500">
              Draft last touched by <span className="text-zinc-300">{draft.updatedBy || "—"}</span>{" "}
              {formatRelative(draft.updatedAt)}
            </span>
          )}
        </div>

        {draft?.isStale && (
          <Callout tone="red" title="Draft is stale">
            The draft is based on revision #{draft.baseRevision} but #{draft.activeRevision} is active. Publishing is
            blocked until you sync.
          </Callout>
        )}

        {/* KPI strip */}
        <div className="grid grid-cols-2 divide-x divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/25 md:grid-cols-3 xl:grid-cols-6 xl:divide-y-0">
          <Stat
            icon={Server}
            label="Caddy"
            loading={!runtime}
            value={
              <span className="flex items-center gap-1.5">
                <StatusDot tone={sv?.running ? "emerald" : "red"} pulse={sv?.running} />
                {sv?.running ? "Running" : "Down"}
              </span>
            }
            sub={
              sv?.running
                ? `up ${formatDuration(sv.uptimeSeconds)} · PID ${sv.pid}`
                : runtime?.supervisorError || "supervisor unreachable"
            }
          />
          <Stat
            icon={Cpu}
            label="Binary"
            loading={!runtime}
            value={
              <span className="font-mono text-[13px]">
                {sv?.caddyVersion || runtime?.activeBinary?.caddyVersion || "—"}
              </span>
            }
            sub={`${plugins} plugins · ${thirdPartyModules} non-std modules`}
          />
          <Stat
            icon={Globe}
            label="Sites"
            loading={loading}
            value={sites.length}
            sub={`${enabled} enabled · ${disabled} disabled · ${addrCount} addrs`}
          />
          <Stat
            icon={GitBranch}
            label="Pending changes"
            loading={loading}
            value={<span className={cn(pendingCount > 0 && "text-amber-300")}>{pendingCount}</span>}
            sub={draft?.hasUnpublishedChanges ? `draft v${draft.draftVersion}` : "draft in sync"}
          />
          <Stat
            icon={History}
            label="Active revision"
            loading={loading}
            value={<span className="font-mono">#{draft?.activeRevision ?? "—"}</span>}
            sub={
              runtime?.activeRevision
                ? `${runtime.activeRevision.source} · ${formatRelative(runtime.activeRevision.createdAt)}`
                : undefined
            }
          />
          <Stat
            icon={Lock}
            label="Operation lock"
            loading={!runtime}
            value={
              runtime?.operationLock?.locked ? (
                <span className="text-[13px] text-amber-300">{runtime.operationLock.operation}</span>
              ) : (
                <span className="text-[13px] text-zinc-300">Idle</span>
              )
            }
            sub={runtime?.operationLock?.locked ? `by ${runtime.operationLock.actor}` : "no operation running"}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-3">
            {/* Pending changes */}
            <Panel
              icon={GitBranch}
              title="Pending changes"
              description="Draft files that differ from the active revision"
              actions={
                <Button size="xs" disabled={!draft?.hasUnpublishedChanges} onClick={onPublish}>
                  <UploadCloud /> Review & publish
                </Button>
              }
              flush
            >
              {loading ? (
                <SkeletonRows rows={3} dense />
              ) : pendingCount === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="Draft is in sync"
                  description="No unpublished changes."
                  className="py-6"
                />
              ) : (
                <div className="divide-y divide-zinc-800/60">
                  {draft?.mainModified && (
                    <button
                      type="button"
                      onClick={onOpenGlobal}
                      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-zinc-900/50 cursor-pointer"
                    >
                      <Badge variant="amber">M</Badge>
                      <FileText className="h-3.5 w-3.5 text-zinc-500" />
                      <span className="font-mono text-[11.5px] text-zinc-200">Caddyfile</span>
                      <ArrowRight className="ml-auto h-3 w-3 text-zinc-600" />
                    </button>
                  )}
                  {changed.map((s) => {
                    const addresses = (s.addresses || []).join(", ")
                    return (
                      <button
                        key={s.path}
                        type="button"
                        onClick={() => onOpenSite(s.path)}
                        className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-zinc-900/50 cursor-pointer"
                      >
                        <Badge variant={s.isNew ? "emerald" : "amber"}>{s.isNew ? "A" : "M"}</Badge>
                        <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        <span className="min-w-0 truncate font-mono text-[11.5px] text-zinc-200" title={s.path}>
                          {s.path}
                        </span>
                        {addresses && (
                          <span
                            className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-zinc-600"
                            title={addresses}
                          >
                            {addresses}
                          </span>
                        )}
                        <ArrowRight className="ml-auto h-3 w-3 shrink-0 text-zinc-600" />
                      </button>
                    )
                  })}
                  {deleted.map((p) => (
                    <div key={p} className="flex items-center gap-2.5 px-3 py-1.5">
                      <Badge variant="red">D</Badge>
                      <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                      <span className="min-w-0 truncate font-mono text-[11.5px] text-zinc-500 line-through" title={p}>
                        {p}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            {/* Sites table */}
            <Panel
              icon={Globe}
              title="Sites"
              description={`${sites.length} site files under sites/*.caddy`}
              actions={
                <Button size="xs" variant="ghost" onClick={() => onNavigate("sites")}>
                  Manage <ArrowRight />
                </Button>
              }
              flush
            >
              {loading ? (
                <SkeletonRows rows={6} dense />
              ) : sites.length === 0 ? (
                <EmptyState icon={Globe} title="No sites yet" className="py-6" />
              ) : (
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-[1] border-b border-zinc-800 bg-zinc-900 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      <tr>
                        <th className="w-8 px-3 py-1.5" />
                        <th className="px-2 py-1.5">Site</th>
                        <th className="px-2 py-1.5">Addresses</th>
                        <th className="w-16 px-2 py-1.5 text-right">Blocks</th>
                        <th className="w-24 px-3 py-1.5">State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/50">
                      {sites.map((s) => (
                        <tr
                          key={s.path}
                          onClick={() => onOpenSite(s.path)}
                          className="cursor-pointer transition-colors hover:bg-zinc-900/50"
                        >
                          <td className="px-3 py-1.5">
                            <StatusDot tone={s.parseError ? "red" : s.disabled ? "zinc" : "emerald"} />
                          </td>
                          <td
                            className={cn(
                              "px-2 py-1.5 font-mono text-[11.5px]",
                              s.disabled ? "text-zinc-500" : "text-zinc-100"
                            )}
                          >
                            {s.name}
                          </td>
                          <td className="max-w-0 truncate px-2 py-1.5 font-mono text-[11px] text-zinc-500">
                            {(s.addresses || []).join(", ")}
                          </td>
                          <td className="px-2 py-1.5 text-right text-zinc-400 tabular">{s.blockCount}</td>
                          <td className="px-3 py-1.5">
                            <div className="flex gap-1">
                              {s.parseError ? (
                                <Badge variant="red">error</Badge>
                              ) : s.disabled ? (
                                <Badge variant="zinc">disabled</Badge>
                              ) : (
                                <Badge variant="emerald">live</Badge>
                              )}
                              {(s.modified || s.isNew) && <StatusDot tone="amber" className="mt-1.5" />}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>

          <div className="space-y-3">
            {/* Recent revisions */}
            <Panel
              icon={History}
              title="Recent revisions"
              actions={
                <Button size="xs" variant="ghost" onClick={() => onNavigate("history")}>
                  All <ArrowRight />
                </Button>
              }
              flush
            >
              {revisions === null ? (
                <SkeletonRows rows={4} dense />
              ) : revisions.length === 0 ? (
                <EmptyState icon={History} title="No revisions" className="py-6" />
              ) : (
                <ol className="relative py-1.5">
                  {revisions.slice(0, 6).map((r, i, arr) => (
                    <li key={r.revisionNumber} className="relative flex gap-3 px-3 py-1.5">
                      {i < arr.length - 1 && <span className="absolute left-[15px] top-5 h-full w-px bg-zinc-800" />}
                      <span
                        className={cn(
                          "relative z-[1] mt-1 h-2 w-2 shrink-0 rounded-full ring-4 ring-zinc-950",
                          r.isActive ? "bg-emerald-400" : r.source === "rollback" ? "bg-violet-400" : "bg-zinc-600"
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11.5px] font-semibold text-zinc-100">
                            #{r.revisionNumber}
                          </span>
                          <Badge variant={r.source === "rollback" ? "violet" : "zinc"}>{r.source}</Badge>
                          {r.isActive && <Badge variant="emerald">active</Badge>}
                          <Tooltip content={formatTime(r.createdAt)}>
                            <span className="ml-auto text-[10.5px] text-zinc-500">{formatRelative(r.createdAt)}</span>
                          </Tooltip>
                        </div>
                        <div className="truncate text-[11px] text-zinc-400">
                          {r.comment || <span className="text-zinc-600">no comment</span>}
                          <span className="text-zinc-600"> · {r.createdBy}</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>

            {/* Activity */}
            <Panel
              icon={Activity}
              title="Recent activity"
              actions={
                <Button size="xs" variant="ghost" onClick={() => onNavigate("history")}>
                  Audit log <ArrowRight />
                </Button>
              }
              flush
            >
              {audit === null ? (
                <SkeletonRows rows={5} dense />
              ) : audit.length === 0 ? (
                <EmptyState icon={Activity} title="No activity" className="py-6" />
              ) : (
                <div className="divide-y divide-zinc-800/50">
                  {audit.slice(0, 8).map((l) => (
                    <div key={l.id} className="flex items-start gap-2.5 px-3 py-1.5">
                      <StatusDot
                        tone={l.status === "success" ? "emerald" : l.status === "conflict" ? "amber" : "red"}
                        className="mt-1.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-zinc-200">{l.action}</span>
                          <span className="truncate font-mono text-[10.5px] text-zinc-500">{l.target}</span>
                          <span className="ml-auto shrink-0 text-[10.5px] text-zinc-600">
                            {formatRelative(l.createdAt)}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-zinc-500">{l.summary}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            {/* Binary */}
            <Panel
              icon={Boxes}
              title="Active binary"
              actions={
                <Button size="xs" variant="ghost" onClick={() => onNavigate("plugins")}>
                  Builder <ArrowRight />
                </Button>
              }
            >
              {!runtime ? (
                <SkeletonRows rows={2} dense className="-m-3" />
              ) : (
                <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 text-[11px]">
                  <dt className="text-zinc-500">Binary ID</dt>
                  <dd className="truncate font-mono text-zinc-200">
                    {sv?.activeBinaryId || runtime.activeBinary?.binaryId || "—"}
                  </dd>
                  <dt className="text-zinc-500">SHA-256</dt>
                  <dd className="truncate font-mono text-zinc-400" title={sv?.binarySha256}>
                    {sv?.binarySha256 ? `${sv.binarySha256.slice(0, 24)}…` : "—"}
                  </dd>
                  <dt className="text-zinc-500">Modules</dt>
                  <dd className="text-zinc-300 tabular">
                    {sv?.modules?.length ?? "—"} total · {thirdPartyModules} non-standard
                  </dd>
                  <dt className="text-zinc-500">Admin socket</dt>
                  <dd className="truncate font-mono text-zinc-400">{sv?.adminSocket || "—"}</dd>
                  {sv?.lastError && (
                    <>
                      <dt className="text-red-400">Last error</dt>
                      <dd className="truncate text-red-300" title={sv.lastError}>
                        {sv.lastError}
                      </dd>
                    </>
                  )}
                </dl>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </div>
  )
}
