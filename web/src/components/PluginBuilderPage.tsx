import {
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Hammer,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  WifiOff,
  X,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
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
  LoadingState,
  Panel,
  ProgressBar,
  SkeletonRows,
  StatusDot,
  Tooltip,
} from "@/components/ui/primitives"
import { api } from "@/lib/api"
import type { AsyncTaskItem, CaddyBinaryItem, Diagnostic, PluginPackage, PluginSearchResult } from "@/lib/types"
import { cn, formatBytes, formatRelative, formatTime } from "@/lib/utils"

const REQUIRED_DEFAULTS = [
  { packagePath: "github.com/fvbommel/caddy-combine-ip-ranges", version: "" },
  { packagePath: "github.com/WeidiDeng/caddy-cloudflare-ip", version: "" },
]

/** Inactive, non-bundled binaries can be deleted; the bundled baseline is kept as a fallback. */
const isDeletable = (b: CaddyBinaryItem) => !b.isActive && b.source !== "bundled" && b.binaryId !== "base-default"

const RUNNING = (t?: AsyncTaskItem | null) => !!t && (t.status === "pending" || t.status === "running")

function taskVariant(status: AsyncTaskItem["status"]) {
  if (status === "succeeded") return "emerald"
  if (status === "running" || status === "pending") return "amber"
  return "red"
}

function parsePlugins(json: string): { packagePath: string; version?: string }[] {
  try {
    return JSON.parse(json || "[]") || []
  } catch {
    return []
  }
}

function Elapsed({ from, to }: { from?: string | null; to?: string | null }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (to) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [to])
  if (!from) return null
  const start = new Date(from).getTime()
  const end = to ? new Date(to).getTime() : Date.now()
  const s = Math.max(0, Math.round((end - start) / 1000))
  return (
    <span className="font-mono tabular">
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  )
}

export function PluginBuilderPage({
  onNotify,
  onRuntimeChanged,
}: {
  onNotify: (msg: string, isError?: boolean) => void
  onRuntimeChanged: () => void
}) {
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [searchResult, setSearchResult] = useState<PluginSearchResult | null>(null)

  const [caddyVersion, setCaddyVersion] = useState("v2.11.4")
  const [selectedPlugins, setSelectedPlugins] = useState<{ packagePath: string; version: string }[]>(REQUIRED_DEFAULTS)
  const [manualPkg, setManualPkg] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const [binaries, setBinaries] = useState<CaddyBinaryItem[] | null>(null)
  const [binariesLoading, setBinariesLoading] = useState(false)
  const [deleteTargets, setDeleteTargets] = useState<CaddyBinaryItem[] | null>(null)
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set())
  const [deleteDone, setDeleteDone] = useState(0)
  const [activeTask, setActiveTask] = useState<AsyncTaskItem | null>(null)
  const [consoleOpen, setConsoleOpen] = useState(true)
  const logRef = useRef<HTMLPreElement>(null)

  const [switchCandidate, setSwitchCandidate] = useState<CaddyBinaryItem | null>(null)
  const [validatingCandidate, setValidatingCandidate] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [candidateCheck, setCandidateCheck] = useState<{
    ok: boolean
    diagnostics?: Diagnostic[]
    rawOutput?: string
    error?: string
  } | null>(null)

  const loadRegistry = async (q: string, refresh = false) => {
    setSearching(true)
    try {
      setSearchResult(await api.searchPlugins(q, refresh))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load plugin registry", true)
    } finally {
      setSearching(false)
    }
  }

  const loadBinaries = async () => {
    setBinariesLoading(true)
    try {
      const res = await api.listBinaries()
      setBinaries(res.binaries || [])
    } catch {
      setBinaries((b) => b ?? [])
    } finally {
      setBinariesLoading(false)
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: initial load on mount only
  useEffect(() => {
    void loadRegistry("", false)
    void loadBinaries()
    // Resume tracking an in-progress build/switch task, if any.
    api
      .listTasks()
      .then((res) => {
        const running = (res.tasks || []).find((t) => RUNNING(t))
        if (running) setActiveTask(running)
      })
      .catch(() => {})
  }, [])

  // Debounced search-as-you-type
  const firstRun = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: debounced search keyed on the query text only
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    const t = setTimeout(() => void loadRegistry(query, false), 350)
    return () => clearTimeout(t)
  }, [query])

  // Poll running build/switch task
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart polling only when the tracked task or its status changes
  useEffect(() => {
    if (!activeTask || !RUNNING(activeTask)) return
    const timer = setInterval(async () => {
      try {
        const updated = await api.getTask(activeTask.taskId, true)
        setActiveTask(updated)
        if (!RUNNING(updated)) {
          void loadBinaries()
          onRuntimeChanged()
          if (updated.status === "succeeded") {
            onNotify(
              updated.taskType === "build"
                ? `Binary build succeeded (${updated.binaryId})`
                : `Switched to binary ${updated.binaryId}`
            )
          } else {
            onNotify(updated.errorMessage || "Task failed", true)
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [activeTask?.taskId, activeTask?.status])

  // Auto-scroll the console to the newest log line
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever new log output arrives
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [activeTask?.logText])

  const toggleSelectPlugin = (pkgPath: string) => {
    setSelectedPlugins((cur) =>
      cur.some((p) => p.packagePath === pkgPath)
        ? cur.filter((p) => p.packagePath !== pkgPath)
        : [...cur, { packagePath: pkgPath, version: "" }]
    )
  }

  const addManual = () => {
    const trimmed = manualPkg.trim()
    if (!trimmed) return
    if (!selectedPlugins.some((p) => p.packagePath === trimmed)) {
      setSelectedPlugins([...selectedPlugins, { packagePath: trimmed, version: "" }])
    }
    setManualPkg("")
  }

  const handleStartBuild = async () => {
    setSubmitting(true)
    try {
      const task = await api.startBuild({
        caddyVersion,
        plugins: selectedPlugins.map((p) => ({
          packagePath: p.packagePath,
          version: p.version.trim() || undefined,
        })),
      })
      setActiveTask(task)
      setConsoleOpen(true)
      onNotify(`Build job submitted (${task.taskId})`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to start build", true)
    } finally {
      setSubmitting(false)
    }
  }

  const openSwitchDialog = async (bin: CaddyBinaryItem) => {
    setSwitchCandidate(bin)
    setCandidateCheck(null)
    setValidatingCandidate(true)
    try {
      setCandidateCheck(await api.validateBinary(bin.binaryId))
    } catch (err) {
      setCandidateCheck({
        ok: false,
        error: err instanceof Error ? err.message : "Candidate binary validation request failed",
      })
    } finally {
      setValidatingCandidate(false)
    }
  }

  const confirmSwitchBinary = async () => {
    if (!switchCandidate) return
    setSwitching(true)
    try {
      const task = await api.switchBinary(switchCandidate.binaryId, true)
      setSwitchCandidate(null)
      setActiveTask(task)
      setConsoleOpen(true)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to initiate binary switch", true)
    } finally {
      setSwitching(false)
    }
  }

  const packages = searchResult?.packages || []
  const selectedSet = useMemo(() => new Set(selectedPlugins.map((p) => p.packagePath)), [selectedPlugins])
  const taskRunning = RUNNING(activeTask)
  const deletable = (binaries || []).filter(isDeletable)
  const deletableBytes = deletable.reduce((n, b) => n + (b.sizeBytes || 0), 0)
  const deleting = deletingIds.size > 0

  const confirmDelete = async () => {
    const targets = deleteTargets || []
    if (targets.length === 0) return
    setDeleteDone(0)
    setDeletingIds(new Set(targets.map((b) => b.binaryId)))
    let freed = 0
    const failures: string[] = []
    // Sequential: each delete takes the global operation lock on the server.
    for (const bin of targets) {
      try {
        const res = await api.deleteBinary(bin.binaryId)
        freed += res.freedBytes || 0
        setBinaries((cur) => (cur || []).filter((b) => b.binaryId !== bin.binaryId))
      } catch (err) {
        failures.push(`${bin.binaryId}: ${err instanceof Error ? err.message : "delete failed"}`)
      } finally {
        setDeleteDone((n) => n + 1)
        setDeletingIds((cur) => {
          const next = new Set(cur)
          next.delete(bin.binaryId)
          return next
        })
      }
    }
    setDeleteTargets(null)
    const okCount = targets.length - failures.length
    if (okCount > 0) {
      onNotify(`Deleted ${okCount} binar${okCount === 1 ? "y" : "ies"} · freed ${formatBytes(freed)}`)
    }
    for (const f of failures) onNotify(f, true)
    void loadBinaries()
  }

  return (
    <div className="flex h-full flex-col animate-fade-in">
      {/* Page header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2">
        <div>
          <h1 className="text-[13px] font-semibold text-zinc-50">Plugins & Builder</h1>
          <p className="text-[10.5px] text-zinc-500">
            Build custom Caddy binaries with xcaddy in an isolated container and switch safely with automatic rollback
          </p>
        </div>
        {activeTask && (
          <button
            type="button"
            onClick={() => setConsoleOpen(true)}
            className="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 cursor-pointer"
          >
            <StatusDot
              tone={taskRunning ? "amber" : activeTask.status === "succeeded" ? "emerald" : "red"}
              pulse={taskRunning}
            />
            <span className="font-mono">{activeTask.taskType}</span>
            <span className="text-zinc-500">{activeTask.status}</span>
            <Elapsed from={activeTask.startedAt || activeTask.createdAt} to={activeTask.finishedAt} />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-[1400px] grid-cols-1 gap-3 p-4 xl:grid-cols-[1fr_380px]">
          {/* Registry */}
          <Panel
            icon={Package}
            title="Plugin registry"
            description={
              searchResult?.updatedAt
                ? `Catalog updated ${formatRelative(searchResult.updatedAt)} · ${searchResult.total ?? packages.length} packages`
                : "Official Caddy package registry"
            }
            actions={
              <Button variant="outline" size="xs" disabled={searching} onClick={() => loadRegistry(query, true)}>
                <RefreshCw className={cn(searching && "animate-spin")} /> Refresh catalog
              </Button>
            }
            flush
            className="flex min-h-100 flex-col"
            bodyClassName="flex min-h-0 flex-1 flex-col"
          >
            <div className="space-y-2 border-b border-zinc-800 p-2">
              {searchResult?.offlineStale && (
                <Callout tone="amber" icon={WifiOff}>
                  Registry unreachable — serving cached catalog from {formatTime(searchResult.updatedAt)}.
                </Callout>
              )}
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <Input
                  className="h-8 pl-7"
                  placeholder="Search package path, module name (dns.providers.cloudflare, rate_limit) or description..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadRegistry(query, false)
                  }}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <ProgressBar active={searching && !!searchResult} />

            <div className="max-h-100 min-h-0 flex-1 overflow-y-auto">
              {searching && !searchResult ? (
                <SkeletonRows rows={8} />
              ) : packages.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No matching plugins"
                  description="Try a different module name or package path."
                />
              ) : (
                <div className={cn("divide-y divide-zinc-800/60 transition-opacity", searching && "opacity-60")}>
                  {packages.slice(0, 80).map((pkg: PluginPackage) => {
                    const isSelected = selectedSet.has(pkg.path)
                    return (
                      <div
                        key={pkg.path}
                        className={cn(
                          "group flex items-start gap-3 px-3 py-2 transition-colors",
                          isSelected ? "bg-emerald-500/[0.04]" : "hover:bg-zinc-900/40"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSelectPlugin(pkg.path)}
                          className={cn(
                            "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer",
                            isSelected
                              ? "border-emerald-500 bg-emerald-500 text-zinc-950"
                              : "border-zinc-700 hover:border-zinc-500"
                          )}
                          aria-label={isSelected ? "Remove from build" : "Add to build"}
                        >
                          {isSelected && <Check className="h-3 w-3" strokeWidth={3} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-mono text-[11.5px] font-medium text-zinc-100">
                              {pkg.path}
                            </span>
                            {pkg.version && <Badge variant="zinc">{pkg.version}</Badge>}
                            {pkg.required && <Badge variant="emerald">required by config</Badge>}
                            {pkg.downloads > 0 && (
                              <span className="text-[10.5px] text-zinc-600 tabular">
                                {pkg.downloads.toLocaleString()} dl
                              </span>
                            )}
                          </div>
                          {pkg.description && (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-500 group-hover:line-clamp-none">
                              {pkg.description}
                            </p>
                          )}
                          {pkg.modules?.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {pkg.modules.slice(0, 6).map((m) => (
                                <span
                                  key={m.name}
                                  className="rounded bg-zinc-900 px-1.5 py-px font-mono text-[10px] text-zinc-400"
                                >
                                  {m.name}
                                </span>
                              ))}
                              {pkg.modules.length > 6 && (
                                <span className="text-[10px] text-zinc-600">+{pkg.modules.length - 6}</span>
                              )}
                            </div>
                          )}
                        </div>
                        <Button
                          size="xs"
                          variant={isSelected ? "secondary" : "outline"}
                          className="shrink-0"
                          onClick={() => toggleSelectPlugin(pkg.path)}
                        >
                          {isSelected ? (
                            <>
                              <Check /> Added
                            </>
                          ) : (
                            <>
                              <Plus /> Add
                            </>
                          )}
                        </Button>
                      </div>
                    )
                  })}
                  {packages.length > 80 && (
                    <div className="px-3 py-2 text-center text-[11px] text-zinc-500">
                      Showing 80 of {packages.length} — refine your search to see more
                    </div>
                  )}
                </div>
              )}
            </div>
          </Panel>

          {/* Build configuration */}
          <div className="space-y-3 xl:sticky xl:top-4 xl:self-start">
            <Panel icon={Hammer} title="Build configuration" description="xcaddy · linux binary · isolated builder">
              <div className="space-y-3">
                <Field label="Caddy version">
                  <Input
                    className="font-mono"
                    placeholder="v2.11.4 or latest"
                    value={caddyVersion}
                    onChange={(e) => setCaddyVersion(e.target.value)}
                  />
                </Field>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-zinc-400">
                      Plugins <span className="text-zinc-600 tabular">({selectedPlugins.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedPlugins(REQUIRED_DEFAULTS)}
                      className="text-[10.5px] text-emerald-400 hover:underline cursor-pointer"
                    >
                      Reset to defaults
                    </button>
                  </div>
                  <div className="max-h-[260px] overflow-y-auto rounded-md border border-zinc-800">
                    {selectedPlugins.length === 0 ? (
                      <div className="px-3 py-4 text-center text-[11px] text-zinc-500">
                        No plugins — vanilla Caddy will be built
                      </div>
                    ) : (
                      selectedPlugins.map((sp, idx) => (
                        <div
                          key={sp.packagePath}
                          className="grid grid-cols-[1fr_84px_24px] items-center gap-1 border-b border-zinc-900 px-1.5 py-1 last:border-b-0 animate-fade-in"
                        >
                          <span className="truncate pl-1 font-mono text-[11px] text-zinc-200" title={sp.packagePath}>
                            {sp.packagePath.replace(/^github\.com\//, "")}
                          </span>
                          <Input
                            className="h-6 font-mono text-[11px]"
                            placeholder="latest"
                            value={sp.version}
                            onChange={(e) => {
                              const next = [...selectedPlugins]
                              next[idx] = { ...sp, version: e.target.value }
                              setSelectedPlugins(next)
                            }}
                          />
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="hover:bg-red-500/10 hover:text-red-400"
                            onClick={() => setSelectedPlugins(selectedPlugins.filter((_, i) => i !== idx))}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="flex gap-1">
                    <Input
                      className="font-mono text-[11px]"
                      placeholder="github.com/owner/repo"
                      value={manualPkg}
                      onChange={(e) => setManualPkg(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") addManual()
                      }}
                    />
                    <Button variant="secondary" size="sm" disabled={!manualPkg.trim()} onClick={addManual}>
                      <Plus /> Add
                    </Button>
                  </div>
                </div>

                <Button className="w-full" loading={submitting} disabled={taskRunning} onClick={handleStartBuild}>
                  <Hammer />
                  {taskRunning && activeTask?.taskType === "build"
                    ? "Building..."
                    : taskRunning
                      ? "Task in progress..."
                      : "Start build"}
                </Button>
              </div>
            </Panel>
          </div>

          {/* Task console */}
          {activeTask && (
            <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 xl:col-span-2 animate-slide-up">
              <button
                type="button"
                onClick={() => setConsoleOpen(!consoleOpen)}
                className="flex w-full items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-left cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-2 text-[11.5px]">
                  <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="truncate font-mono font-medium text-zinc-100">{activeTask.taskId}</span>
                  <span className="text-zinc-500">
                    {activeTask.taskType === "build" ? "plugin build" : "binary switch"}
                  </span>
                  <Badge variant={taskVariant(activeTask.status)} dot>
                    {activeTask.status}
                  </Badge>
                  <span className="text-[11px] text-zinc-500">
                    <Elapsed from={activeTask.startedAt || activeTask.createdAt} to={activeTask.finishedAt} />
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {!taskRunning && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveTask(null)
                      }}
                    >
                      <X /> Dismiss
                    </Button>
                  )}
                  <ChevronDown
                    className={cn("h-3.5 w-3.5 text-zinc-500 transition-transform", !consoleOpen && "-rotate-90")}
                  />
                </div>
              </button>
              <ProgressBar active={taskRunning} />
              {consoleOpen && (
                <pre
                  ref={logRef}
                  className="max-h-[300px] overflow-y-auto p-3 font-mono text-[11px] leading-[18px] text-zinc-300 whitespace-pre-wrap"
                >
                  {activeTask.logText || (
                    <span className="flex items-center gap-2 text-zinc-500">
                      <span className="inline-block h-3 w-1.5 animate-pulse bg-zinc-500" /> Waiting for log output...
                    </span>
                  )}
                  {taskRunning && activeTask.logText && (
                    <span className="ml-0.5 inline-block h-3 w-1.5 translate-y-0.5 animate-pulse bg-emerald-400" />
                  )}
                </pre>
              )}
            </div>
          )}

          {/* Managed binaries */}
          <Panel
            icon={Boxes}
            title="Managed Caddy binaries"
            description="Candidate binaries are validated against the active config before switching; failed startups roll back automatically"
            actions={
              <>
                {deletable.length > 0 && (
                  <Tooltip content="Delete every inactive build (the active and bundled binaries are kept)">
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-zinc-400 hover:bg-red-500/10 hover:text-red-400"
                      disabled={taskRunning || deleting}
                      onClick={() => setDeleteTargets(deletable)}
                    >
                      <Trash2 /> Clean up {deletable.length} old build{deletable.length === 1 ? "" : "s"}
                      <span className="text-zinc-500 tabular">{`· ${formatBytes(deletableBytes)}`}</span>
                    </Button>
                  </Tooltip>
                )}
                <Button variant="outline" size="xs" loading={binariesLoading} onClick={loadBinaries}>
                  <RefreshCw /> Refresh
                </Button>
              </>
            }
            flush
            className="xl:col-span-2"
          >
            {binaries === null ? (
              <SkeletonRows rows={3} />
            ) : binaries.length === 0 ? (
              <EmptyState icon={Cpu} title="No managed binaries" description="Build one above to get started." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-xs">
                  <thead className="border-b border-zinc-800 bg-zinc-900/40 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    <tr>
                      <th className="px-3 py-2">Binary</th>
                      <th className="w-28 px-3 py-2">Version</th>
                      <th className="px-3 py-2">Plugins</th>
                      <th className="w-36 px-3 py-2">SHA-256</th>
                      <th className="w-20 px-3 py-2 text-right">Size</th>
                      <th className="w-24 px-3 py-2">Created</th>
                      <th className="w-48 px-3 py-2 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {binaries.map((bin) => {
                      const plugins = parsePlugins(bin.pluginsJson)
                      return (
                        <tr
                          key={bin.binaryId}
                          className={cn(
                            "transition-[background-color,opacity] hover:bg-zinc-900/40",
                            bin.isActive && "bg-emerald-500/[0.03]",
                            deletingIds.has(bin.binaryId) && "pointer-events-none opacity-40"
                          )}
                        >
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <Cpu
                                className={cn(
                                  "h-3.5 w-3.5 shrink-0",
                                  bin.isActive ? "text-emerald-400" : "text-zinc-500"
                                )}
                              />
                              <span className="font-mono text-[11.5px] font-medium text-zinc-100">{bin.binaryId}</span>
                              <Badge variant={bin.source === "bundled" ? "sky" : "zinc"}>
                                {bin.source === "bundled" ? "bundled" : "xcaddy"}
                              </Badge>
                            </div>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-emerald-400">{bin.caddyVersion}</td>
                          <td className="max-w-0 px-3 py-2">
                            {plugins.length > 0 ? (
                              <Tooltip
                                content={
                                  <div className="space-y-0.5 font-mono text-[10.5px]">
                                    {plugins.map((p) => (
                                      <div key={p.packagePath}>
                                        {p.packagePath}
                                        {p.version ? `@${p.version}` : ""}
                                      </div>
                                    ))}
                                  </div>
                                }
                              >
                                <div className="flex items-center gap-1 overflow-hidden">
                                  {plugins.slice(0, 2).map((p) => (
                                    <span
                                      key={p.packagePath}
                                      className="truncate rounded border border-zinc-800 bg-zinc-900 px-1.5 py-px font-mono text-[10.5px] text-zinc-300"
                                    >
                                      {p.packagePath.split("/").slice(-1)[0]}
                                    </span>
                                  ))}
                                  {plugins.length > 2 && (
                                    <span className="shrink-0 text-[10.5px] text-zinc-500">+{plugins.length - 2}</span>
                                  )}
                                </div>
                              </Tooltip>
                            ) : (
                              <span className="text-[11px] text-zinc-600">none</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {bin.sha256 ? (
                              <button
                                type="button"
                                title={`${bin.sha256} — click to copy`}
                                onClick={() => {
                                  void navigator.clipboard?.writeText(bin.sha256)
                                  onNotify("SHA-256 copied to clipboard")
                                }}
                                className="group/sha flex items-center gap-1 font-mono text-[11px] text-zinc-500 hover:text-zinc-200 cursor-pointer"
                              >
                                {bin.sha256.slice(0, 12)}…
                                <Copy className="h-3 w-3 opacity-0 group-hover/sha:opacity-100" />
                              </button>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[11px] text-zinc-400 tabular">
                            {formatBytes(bin.sizeBytes)}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-zinc-400">
                            <Tooltip content={formatTime(bin.createdAt)}>
                              <span>{formatRelative(bin.createdAt)}</span>
                            </Tooltip>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center justify-end gap-1">
                              {bin.isActive ? (
                                <Badge variant="emerald">
                                  <CheckCircle2 /> Active
                                </Badge>
                              ) : (
                                <Button
                                  variant="secondary"
                                  size="xs"
                                  disabled={taskRunning || deleting}
                                  onClick={() => openSwitchDialog(bin)}
                                >
                                  <ShieldCheck /> Validate & switch
                                </Button>
                              )}
                              <Tooltip
                                content={
                                  bin.isActive
                                    ? "The active binary cannot be deleted"
                                    : !isDeletable(bin)
                                      ? "The bundled baseline is kept as a fallback"
                                      : "Delete this binary"
                                }
                              >
                                {/* span wrapper keeps the tooltip working on disabled buttons */}
                                <span className="inline-flex">
                                  <Button
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Delete ${bin.binaryId}`}
                                    className="hover:bg-red-500/10 hover:text-red-400"
                                    disabled={!isDeletable(bin) || taskRunning || deleting}
                                    loading={deletingIds.has(bin.binaryId)}
                                    onClick={() => setDeleteTargets([bin])}
                                  >
                                    <Trash2 />
                                  </Button>
                                </span>
                              </Tooltip>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Delete binaries confirmation */}
      <ConfirmDialog
        open={deleteTargets !== null}
        onOpenChange={(o) => !o && !deleting && setDeleteTargets(null)}
        icon={Trash2}
        tone="red"
        title={
          deleteTargets?.length === 1
            ? `Delete binary ${deleteTargets[0].binaryId}?`
            : `Delete ${deleteTargets?.length ?? 0} old binaries?`
        }
        description="Removes the staged copy in the Caddy container and the builder artifact, then drops it from the registry. Configuration revisions are not affected. This cannot be undone — you can rebuild it later."
        confirmLabel={
          deleting
            ? `Deleting ${Math.min(deleteDone + 1, deleteTargets?.length ?? 0)}/${deleteTargets?.length ?? 0}…`
            : `Delete${(deleteTargets?.length ?? 0) > 1 ? ` ${deleteTargets?.length}` : ""} · ${formatBytes(
                (deleteTargets || []).reduce((n, b) => n + (b.sizeBytes || 0), 0)
              )}`
        }
        loading={deleting}
        onConfirm={confirmDelete}
      >
        <div className="max-h-56 overflow-y-auto rounded-md border border-zinc-800">
          {(deleteTargets || []).map((b) => {
            const pluginCount = parsePlugins(b.pluginsJson).length
            return (
              <div
                key={b.binaryId}
                className="flex items-center gap-2 border-b border-zinc-900 px-2.5 py-1.5 text-[11px] last:border-b-0"
              >
                <Cpu className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <span className="truncate font-mono text-zinc-200">{b.binaryId}</span>
                <span className="font-mono text-emerald-400/80">{b.caddyVersion}</span>
                <span className="text-zinc-600">
                  {pluginCount} plugin{pluginCount === 1 ? "" : "s"} · {formatRelative(b.createdAt)}
                </span>
                <span className="ml-auto shrink-0 font-mono text-zinc-400 tabular">{formatBytes(b.sizeBytes)}</span>
              </div>
            )
          })}
        </div>
      </ConfirmDialog>

      {/* Candidate binary validation & switch confirmation */}
      <Dialog open={Boolean(switchCandidate)} onOpenChange={(open) => !open && !switching && setSwitchCandidate(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader icon={Cpu} tone="amber">
            <DialogTitle>
              Switch binary · <span className="font-mono">{switchCandidate?.binaryId}</span>
            </DialogTitle>
            <DialogDescription>
              Switching restarts the Caddy subprocess ({switchCandidate?.caddyVersion}) and may briefly interrupt
              traffic. If startup or health checks fail, the supervisor restores the previous binary automatically.
            </DialogDescription>
          </DialogHeader>
          <ProgressBar active={validatingCandidate} />
          <DialogBody>
            {validatingCandidate && (
              <LoadingState label="Running adapt & validate preflight with the candidate binary..." className="py-6" />
            )}
            {!validatingCandidate && candidateCheck && (
              <div className="animate-fade-in">
                {candidateCheck.ok ? (
                  <Callout tone="emerald" title="Preflight passed">
                    Candidate binary is compatible with all active sites and global plugin directives.
                  </Callout>
                ) : (
                  <Callout tone="red" title="Preflight failed — switch blocked">
                    {candidateCheck.error}
                    {candidateCheck.diagnostics?.map((d, i) => (
                      <div key={i} className="mt-1 font-mono text-[11px]">
                        {d.file ? `${d.file}${d.line ? `:${d.line}` : ""} — ` : ""}
                        {d.message}
                      </div>
                    ))}
                  </Callout>
                )}
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={switching} onClick={() => setSwitchCandidate(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={validatingCandidate || !candidateCheck?.ok}
              loading={switching}
              onClick={confirmSwitchBinary}
            >
              Confirm restart & switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
