import { useEffect, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Hammer,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react"
import { api } from "@/lib/api"
import type {
  AsyncTaskItem,
  CaddyBinaryItem,
  Diagnostic,
  PluginPackage,
  PluginSearchResult,
} from "@/lib/types"
import { formatBytes, formatTime } from "@/lib/utils"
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

const REQUIRED_DEFAULTS = [
  { packagePath: "github.com/fvbommel/caddy-combine-ip-ranges", version: "" },
  { packagePath: "github.com/WeidiDeng/caddy-cloudflare-ip", version: "" },
]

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
  const [selectedPlugins, setSelectedPlugins] = useState<
    { packagePath: string; version: string }[]
  >(REQUIRED_DEFAULTS)
  const [manualPkg, setManualPkg] = useState("")

  const [binaries, setBinaries] = useState<CaddyBinaryItem[]>([])
  const [activeTask, setActiveTask] = useState<AsyncTaskItem | null>(null)

  // Switch validation & confirmation modal
  const [switchCandidate, setSwitchCandidate] = useState<CaddyBinaryItem | null>(null)
  const [validatingCandidate, setValidatingCandidate] = useState(false)
  const [candidateCheck, setCandidateCheck] = useState<{
    ok: boolean
    diagnostics?: Diagnostic[]
    rawOutput?: string
    error?: string
  } | null>(null)

  const loadRegistry = async (q: string, refresh = false) => {
    setSearching(true)
    try {
      const res = await api.searchPlugins(q, refresh)
      setSearchResult(res)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load plugin registry", true)
    } finally {
      setSearching(false)
    }
  }

  const loadBinaries = async () => {
    try {
      const res = await api.listBinaries()
      setBinaries(res.binaries || [])
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadRegistry("", false)
    loadBinaries()
  }, [])

  // Poll running build/switch task
  useEffect(() => {
    if (!activeTask) return
    if (activeTask.status !== "pending" && activeTask.status !== "running") return

    const timer = setInterval(async () => {
      try {
        const updated = await api.getTask(activeTask.taskId)
        setActiveTask(updated)
        if (updated.status !== "pending" && updated.status !== "running") {
          loadBinaries()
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

  const toggleSelectPlugin = (pkgPath: string, defaultVer = "") => {
    const exists = selectedPlugins.some((p) => p.packagePath === pkgPath)
    if (exists) {
      setSelectedPlugins(selectedPlugins.filter((p) => p.packagePath !== pkgPath))
    } else {
      setSelectedPlugins([...selectedPlugins, { packagePath: pkgPath, version: defaultVer }])
    }
  }

  const handleStartBuild = async () => {
    try {
      const task = await api.startBuild({
        caddyVersion,
        plugins: selectedPlugins.map((p) => ({
          packagePath: p.packagePath,
          version: p.version.trim() || undefined,
        })),
      })
      setActiveTask(task)
      onNotify(`Build job submitted (${task.taskId})`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to start build", true)
    }
  }

  const openSwitchDialog = async (bin: CaddyBinaryItem) => {
    setSwitchCandidate(bin)
    setCandidateCheck(null)
    setValidatingCandidate(true)
    try {
      const res = await api.validateBinary(bin.binaryId)
      setCandidateCheck(res)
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
    try {
      const task = await api.switchBinary(switchCandidate.binaryId, true)
      setSwitchCandidate(null)
      setActiveTask(task)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to initiate binary switch", true)
    }
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl space-y-8">
        {/* Section 1: Builder & Official Registry Search */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Registry Search Column */}
          <div className="space-y-3 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Official Caddy Plugin Registry (/api/packages)
                </h2>
                <p className="text-xs text-zinc-400">
                  Search by Go package path, Caddy module name, or description; caches the latest fetched catalog offline
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                {searchResult?.updatedAt && (
                  <span>Updated: {formatTime(searchResult.updatedAt)}</span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={searching}
                  onClick={() => loadRegistry(query, true)}
                >
                  <RefreshCw className={`h-3 w-3 ${searching ? "animate-spin" : ""}`} />
                  Refresh Catalog
                </Button>
              </div>
            </div>

            {searchResult?.offlineStale && (
              <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  Unable to reach the official registry; serving cached local catalog (cached at {formatTime(searchResult.updatedAt)}).
                </span>
              </div>
            )}

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-zinc-500" />
                <Input
                  className="pl-8"
                  placeholder="Search package path, module name (e.g. dns.providers.cloudflare / rate_limit), or description..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") loadRegistry(query, false)
                  }}
                />
              </div>
              <Button variant="secondary" onClick={() => loadRegistry(query, false)}>
                Search
              </Button>
            </div>

            <div className="max-h-[420px] divide-y divide-zinc-800/80 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950">
              {(searchResult?.packages || []).slice(0, 80).map((pkg: PluginPackage) => {
                const isSelected = selectedPlugins.some((p) => p.packagePath === pkg.path)
                return (
                  <div
                    key={pkg.path}
                    className="flex items-start justify-between gap-3 p-3 hover:bg-zinc-900/40"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-medium text-zinc-100">
                          {pkg.path}
                        </span>
                        {pkg.version && <Badge variant="zinc">{pkg.version}</Badge>}
                        {pkg.required && <Badge variant="emerald">Required by Active Config</Badge>}
                      </div>
                      {pkg.description && (
                        <p className="line-clamp-2 text-xs text-zinc-400">{pkg.description}</p>
                      )}
                      {pkg.modules?.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {pkg.modules.slice(0, 5).map((m) => (
                            <span
                              key={m.name}
                              className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                            >
                              {m.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant={isSelected ? "secondary" : "outline"}
                      onClick={() => toggleSelectPlugin(pkg.path, "")}
                    >
                      {isSelected ? "Selected" : "Add to Build"}
                    </Button>
                  </div>
                )
              })}
              {!searching && (searchResult?.packages?.length || 0) === 0 && (
                <div className="py-10 text-center text-xs text-zinc-500">No matching plugins found</div>
              )}
            </div>
          </div>

          {/* Build Parameters Column */}
          <div className="space-y-4 rounded-md border border-zinc-800 bg-zinc-950/60 p-4 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">Isolated xcaddy Build Configuration</h3>
                <p className="text-[11px] text-zinc-400">
                  Compiles Linux binaries asynchronously in an isolated builder container
                </p>
              </div>
              <Hammer className="h-4 w-4 text-emerald-400" />
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-300">Target Caddy Version</label>
              <Input
                className="font-mono"
                placeholder="e.g. v2.11.4 or latest"
                value={caddyVersion}
                onChange={(e) => setCaddyVersion(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs text-zinc-300">
                  Selected Plugins ({selectedPlugins.length})
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedPlugins(REQUIRED_DEFAULTS)}
                  className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                >
                  Reset to Required Defaults
                </button>
              </div>

              <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
                {selectedPlugins.map((sp, idx) => (
                  <div
                    key={sp.packagePath}
                    className="grid grid-cols-[1fr_100px_28px] items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900/50 p-1.5"
                  >
                    <span className="truncate font-mono text-[11px] text-zinc-200" title={sp.packagePath}>
                      {sp.packagePath}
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
                      size="icon"
                      className="h-6 w-6"
                      onClick={() =>
                        setSelectedPlugins(selectedPlugins.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="h-3 w-3 text-zinc-500 hover:text-red-400" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="flex gap-1.5 pt-1">
                <Input
                  className="font-mono text-xs"
                  placeholder="Enter package path manually (github.com/owner/repo)"
                  value={manualPkg}
                  onChange={(e) => setManualPkg(e.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const trimmed = manualPkg.trim()
                    if (!trimmed) return
                    if (!selectedPlugins.some((p) => p.packagePath === trimmed)) {
                      setSelectedPlugins([
                        ...selectedPlugins,
                        { packagePath: trimmed, version: "" },
                      ])
                    }
                    setManualPkg("")
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
            </div>

            <Button
              className="w-full"
              disabled={
                activeTask?.status === "running" || activeTask?.status === "pending"
              }
              onClick={handleStartBuild}
            >
              {activeTask?.taskType === "build" && activeTask?.status === "running" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Building Asynchronously...
                </>
              ) : (
                <>
                  <Hammer className="h-4 w-4" /> Start Async Linux Binary Build
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Live Task Log Console */}
        {activeTask && (
          <div className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-4 py-2">
              <div className="flex items-center gap-2 text-xs">
                <Terminal className="h-4 w-4 text-emerald-400" />
                <span className="font-mono font-medium text-zinc-100">
                  Task {activeTask.taskId} ({activeTask.taskType === "build" ? "Plugin Build" : "Binary Switch"})
                </span>
                <Badge
                  variant={
                    activeTask.status === "succeeded"
                      ? "emerald"
                      : activeTask.status === "running" || activeTask.status === "pending"
                        ? "amber"
                        : "red"
                  }
                >
                  {activeTask.status}
                </Badge>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setActiveTask(null)}>
                Hide Logs
              </Button>
            </div>
            <pre className="max-h-[280px] overflow-y-auto p-3.5 font-mono text-[11px] leading-5 text-zinc-300 whitespace-pre-wrap">
              {activeTask.logText || "Waiting for log output..."}
            </pre>
          </div>
        )}

        {/* Section 2: Managed Binaries & Switching */}
        <div className="space-y-3 border-t border-zinc-800 pt-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Managed Caddy Binaries
              </h2>
              <p className="text-xs text-zinc-400">
                Validates the active configuration against the candidate binary before switching; automatically rolls back to the previous binary if startup or health checks fail
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={loadBinaries}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh List
            </Button>
          </div>

          <div className="divide-y divide-zinc-800 rounded-md border border-zinc-800 bg-zinc-950">
            {binaries.map((bin) => {
              let plugins: { packagePath: string; version?: string }[] = []
              try {
                plugins = JSON.parse(bin.pluginsJson || "[]")
              } catch {
                plugins = []
              }
              return (
                <div
                  key={bin.binaryId}
                  className="flex flex-wrap items-center justify-between gap-4 p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Cpu className="h-4 w-4 text-zinc-400" />
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {bin.binaryId}
                      </span>
                      <Badge variant={bin.isActive ? "emerald" : "zinc"}>
                        {bin.isActive ? "Running" : bin.source === "bundled" ? "Bundled Base Image" : "xcaddy Build"}
                      </Badge>
                      <span className="font-mono text-xs text-emerald-400">
                        {bin.caddyVersion}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {formatBytes(bin.sizeBytes)} · {formatTime(bin.createdAt)}
                      </span>
                    </div>

                    <div className="font-mono text-[11px] text-zinc-500">
                      SHA-256: {bin.sha256 || "—"}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {plugins.length > 0 ? (
                        plugins.map((p) => (
                          <span
                            key={p.packagePath}
                            className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                          >
                            {p.packagePath}
                            {p.version ? `@${p.version}` : ""}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-zinc-500">No third-party plugins</span>
                      )}
                    </div>
                  </div>

                  <div>
                    {bin.isActive ? (
                      <Badge variant="emerald" className="px-2.5 py-1">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Active Binary
                      </Badge>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openSwitchDialog(bin)}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" /> Validate & Switch
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Candidate Binary Validation & Switch Confirmation Dialog */}
      <Dialog
        open={Boolean(switchCandidate)}
        onOpenChange={(open) => !open && setSwitchCandidate(null)}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Switch Caddy Binary: {switchCandidate?.binaryId} ({switchCandidate?.caddyVersion})
            </DialogTitle>
            <DialogDescription>
              Switching restarts the Caddy subprocess and may briefly interrupt traffic. If startup or health checks fail, the supervisor will automatically restore the previous binary.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            {validatingCandidate && (
              <div className="flex items-center gap-2 text-zinc-300">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                Running adapt & validate preflight against the active configuration with candidate binary...
              </div>
            )}

            {!validatingCandidate && candidateCheck && (
              <>
                {candidateCheck.ok ? (
                  <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200">
                    Preflight passed: Candidate binary is fully compatible with all active sites and global plugin directives.
                  </div>
                ) : (
                  <div className="space-y-2 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-red-200">
                    <div className="font-semibold">
                      Preflight failed (switch blocked): {candidateCheck.error}
                    </div>
                    {candidateCheck.diagnostics?.map((d, i) => (
                      <div key={i} className="font-mono text-[11px]">
                        {d.file ? `${d.file}${d.line ? `:${d.line}` : ""} — ` : ""}
                        {d.message}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setSwitchCandidate(null)}>
              Cancel
            </Button>
            <Button
              disabled={validatingCandidate || !candidateCheck?.ok}
              onClick={confirmSwitchBinary}
            >
              Confirm Restart & Switch Binary
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
