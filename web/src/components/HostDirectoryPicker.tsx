import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronRight,
  CornerDownLeft,
  Folder,
  FolderOpen,
  HardDrive,
  X,
} from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge, Callout, ProgressBar, Skeleton } from "@/components/ui/primitives"
import { api } from "@/lib/api"
import type { HostDirectory, HostDirectoryListing } from "@/lib/types"
import { cn } from "@/lib/utils"

type SelectedDirectory = HostDirectory & { managed: boolean }
type Root = HostDirectoryListing["roots"][number]

function displayPath(directory: HostDirectory) {
  if (directory.path === ".") return directory.root
  return directory.root === "/" ? `/${directory.path}` : `${directory.root}/${directory.path}`
}

function rootLabel(root: Root) {
  if (root.host) return { text: "any path", variant: "sky" as const }
  if (root.managed) return { text: "managed", variant: "emerald" as const }
  return { text: "external", variant: "zinc" as const }
}

/** Map an absolute host path onto the most specific allowed root. */
function resolveTypedPath(input: string, roots: Root[]): SelectedDirectory | string {
  const raw = input.trim().replace(/\/{2,}/g, "/")
  if (!raw.startsWith("/")) return "Enter an absolute path, e.g. /root/site"
  const abs = raw.length > 1 ? raw.replace(/\/+$/, "") : raw
  const parts = abs.split("/").filter(Boolean)
  if (parts.some((p) => p === "." || p === "..")) return "Paths may not contain . or .. segments"
  const root = roots
    .filter((r) => abs === r.path || abs.startsWith(r.path === "/" ? "/" : `${r.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (!root) {
    return `${abs} is outside the allowed roots (${roots.map((r) => r.path).join(", ")}). Start the host agent with -allow-any-path or add an -external-root.`
  }
  const rel = root.path === "/" ? abs.slice(1) : abs.slice(root.path.length + 1)
  return { root: root.path, path: rel || ".", managed: root.managed }
}

export function HostDirectoryPicker({
  selected,
  onSelect,
}: {
  selected: SelectedDirectory | null
  onSelect: (directory: SelectedDirectory | null) => void
}) {
  const [listing, setListing] = useState<HostDirectoryListing | null>(null)
  const [roots, setRoots] = useState<Root[]>([])
  const [directory, setDirectory] = useState<SelectedDirectory | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [pathInput, setPathInput] = useState("")

  async function browse(next: SelectedDirectory | null) {
    setLoading(true)
    setError("")
    try {
      const result = await api.hostDirectories(next || undefined)
      setListing(result)
      setRoots(result.roots || [])
      setDirectory(next)
      setPathInput(next ? displayPath(next) : "")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read host directories")
    } finally {
      setLoading(false)
    }
  }

  function goToTypedPath() {
    if (loading || !pathInput.trim()) return
    const target = resolveTypedPath(pathInput, roots)
    if (typeof target === "string") {
      setError(target)
      return
    }
    void browse(target)
  }

  if (selected) {
    return (
      <div className="space-y-2 animate-fade-in">
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/6 px-2.5 py-2">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-zinc-100">{displayPath(selected)}</span>
          {selected.managed ? <Badge variant="emerald">Managed</Badge> : <Badge variant="amber">Read-only mount</Badge>}
          <Button type="button" size="icon-xs" variant="ghost" onClick={() => onSelect(null)} title="Clear selection">
            <X />
          </Button>
        </div>
        {!selected.managed && (
          <Callout tone="amber">
            The directory is bind-mounted read-only into Caddy. Mounting it for the first time recreates the Caddy
            container and may briefly interrupt site traffic.
          </Callout>
        )}
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="space-y-2">
        <Button type="button" size="sm" variant="outline" loading={loading} onClick={() => browse(null)}>
          <HardDrive /> {loading ? "Loading directories..." : "Browse Host Directories"}
        </Button>
        {error && (
          <p role="alert" className="text-[11px] text-red-400">
            {error}
          </p>
        )}
      </div>
    )
  }

  const crumbs = directory ? [directory.root, ...(directory.path === "." ? [] : directory.path.split("/"))] : []
  const blocked = Boolean(directory && listing.selectable === false)

  const items = directory
    ? listing.names.map((name) => ({
        key: name,
        label: name,
        root: undefined as Root | undefined,
        onOpen: () =>
          browse({
            ...directory,
            path: directory.path === "." ? name : `${directory.path}/${name}`,
          }),
      }))
    : roots.map((root) => ({
        key: root.path,
        label: root.host ? "/ (host filesystem)" : root.path,
        root,
        onOpen: () => browse({ root: root.path, path: ".", managed: root.managed }),
      }))

  return (
    <div className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950 animate-fade-in">
      {/* Toolbar */}
      <div className="flex items-center gap-1.5 border-b border-zinc-800 bg-zinc-900/50 px-1.5 py-1">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={loading || !directory}
          title="Up one level"
          onClick={() => {
            if (!directory) return
            if (directory.path === ".") {
              void browse(null)
              return
            }
            const parent = directory.path.split("/").slice(0, -1).join("/") || "."
            void browse({ ...directory, path: parent })
          }}
        >
          <ArrowUp />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden font-mono text-[11px] text-zinc-400">
          <button
            type="button"
            disabled={loading}
            className="shrink-0 rounded px-1 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            onClick={() => browse(null)}
          >
            roots
          </button>
          {crumbs.map((c, i) => (
            <span key={`${i}-${c}`} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
              <button
                type="button"
                disabled={loading}
                className={cn(
                  "truncate rounded px-1 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer",
                  i === crumbs.length - 1 && "text-zinc-100"
                )}
                onClick={() => {
                  if (!directory) return
                  if (i === 0) return void browse({ ...directory, path: "." })
                  void browse({ ...directory, path: crumbs.slice(1, i + 1).join("/") })
                }}
              >
                {c}
              </button>
            </span>
          ))}
        </div>
        {directory && (
          <Button
            type="button"
            size="xs"
            disabled={loading || blocked}
            title={blocked ? listing.reason : undefined}
            onClick={() => onSelect(directory)}
          >
            <Check /> Select
          </Button>
        )}
      </div>

      {/* Go to path */}
      <div className="flex items-center gap-1 border-b border-zinc-800 px-1.5 py-1">
        <Input
          className="h-6 font-mono text-[11px]"
          placeholder={roots.some((r) => r.host) ? "Go to path, e.g. /root/site" : "Go to path inside an allowed root"}
          aria-label="Host directory path"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return
            e.preventDefault()
            goToTypedPath()
          }}
          disabled={loading}
          spellCheck={false}
        />
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={loading || !pathInput.trim()}
          title="Go to path"
          onClick={goToTypedPath}
        >
          <CornerDownLeft />
        </Button>
      </div>
      <ProgressBar active={loading} />

      {blocked && listing.reason && (
        <div className="flex items-start gap-1.5 border-b border-zinc-800 bg-amber-500/[0.06] px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="mt-px h-3 w-3 shrink-0 text-amber-400" />
          <span>{listing.reason}</span>
        </div>
      )}

      {/* Listing */}
      <div className="max-h-48 overflow-y-auto py-0.5">
        {loading && items.length === 0 ? (
          <div className="space-y-1.5 p-2">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ) : listing.listingError ? (
          <p role="alert" className="px-3 py-3 text-[11px] text-red-400">
            {listing.listingError}
          </p>
        ) : items.length === 0 ? (
          <p className="px-3 py-3 text-[11px] text-zinc-500">No subdirectories in this directory.</p>
        ) : (
          items.map((it) => {
            const label = it.root ? rootLabel(it.root) : null
            return (
              <button
                key={it.key}
                type="button"
                disabled={loading}
                onClick={it.onOpen}
                className="flex w-full items-center gap-2 px-2.5 py-1 text-left font-mono text-[11px] text-zinc-300 transition-colors hover:bg-zinc-800/60 hover:text-zinc-50 disabled:opacity-60 cursor-pointer"
              >
                {directory ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                ) : (
                  <HardDrive className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                )}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {label && <Badge variant={label.variant}>{label.text}</Badge>}
                <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
              </button>
            )
          })
        )}
      </div>
      {!directory && !roots.some((r) => r.host) && (
        <p className="border-t border-zinc-800 px-2.5 py-1.5 text-[10.5px] text-zinc-500">
          Only these roots are available. Start the host agent with{" "}
          <code className="text-zinc-400">-allow-any-path</code> to browse any host directory.
        </p>
      )}
      {error && (
        <p role="alert" className="border-t border-zinc-800 px-2.5 py-1.5 text-[11px] text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
