import { useState } from "react"
import { ArrowUp, Check, ChevronRight, Folder, FolderOpen, HardDrive, X } from "lucide-react"
import { api } from "@/lib/api"
import type { HostDirectory, HostDirectoryListing } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Badge, Callout, ProgressBar, Skeleton } from "@/components/ui/primitives"
import { cn } from "@/lib/utils"

type SelectedDirectory = HostDirectory & { managed: boolean }

function displayPath(directory: HostDirectory) {
  return directory.path === "." ? directory.root : directory.root + "/" + directory.path
}

export function HostDirectoryPicker({
  selected,
  onSelect,
}: {
  selected: SelectedDirectory | null
  onSelect: (directory: SelectedDirectory | null) => void
}) {
  const [listing, setListing] = useState<HostDirectoryListing | null>(null)
  const [directory, setDirectory] = useState<SelectedDirectory | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  async function browse(next: SelectedDirectory | null) {
    setLoading(true)
    setError("")
    try {
      const result = await api.hostDirectories(next || undefined)
      setListing(result)
      setDirectory(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read host directories")
    } finally {
      setLoading(false)
    }
  }

  if (selected) {
    return (
      <div className="space-y-2 animate-fade-in">
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-2.5 py-2">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-zinc-100">
            {displayPath(selected)}
          </span>
          {selected.managed ? (
            <Badge variant="emerald">Mounted</Badge>
          ) : (
            <Badge variant="amber">New mount</Badge>
          )}
          <Button size="icon-xs" variant="ghost" onClick={() => onSelect(null)} title="Clear selection">
            <X />
          </Button>
        </div>
        {!selected.managed && (
          <Callout tone="amber">
            Mounting this directory for the first time will recreate the Caddy container and may briefly
            interrupt site traffic.
          </Callout>
        )}
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="space-y-2">
        <Button size="sm" variant="outline" loading={loading} onClick={() => browse(null)}>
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

  const crumbs = directory
    ? [directory.root, ...(directory.path === "." ? [] : directory.path.split("/"))]
    : []

  const items = directory
    ? listing.names.map((name) => ({
        key: name,
        label: name,
        managed: undefined as boolean | undefined,
        onOpen: () =>
          browse({
            ...directory,
            path: directory.path === "." ? name : directory.path + "/" + name,
          }),
      }))
    : listing.roots.map((root) => ({
        key: root.path,
        label: root.path,
        managed: root.managed,
        onOpen: () => browse({ root: root.path, path: ".", managed: root.managed }),
      }))

  return (
    <div className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950 animate-fade-in">
      {/* Toolbar */}
      <div className="flex items-center gap-1.5 border-b border-zinc-800 bg-zinc-900/50 px-1.5 py-1">
        <Button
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
            className="shrink-0 rounded px-1 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            onClick={() => browse(null)}
          >
            roots
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
              <button
                type="button"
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
          <Button size="xs" disabled={loading} onClick={() => onSelect(directory)}>
            <Check /> Select
          </Button>
        )}
      </div>
      <ProgressBar active={loading} />

      {/* Listing */}
      <div className="max-h-40 overflow-y-auto py-0.5">
        {loading && items.length === 0 ? (
          <div className="space-y-1.5 p-2">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ) : items.length === 0 ? (
          <p className="px-3 py-3 text-[11px] text-zinc-500">No subdirectories in this directory.</p>
        ) : (
          items.map((it) => (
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
              {it.managed !== undefined && (
                <Badge variant={it.managed ? "emerald" : "zinc"}>
                  {it.managed ? "mounted" : "unmounted"}
                </Badge>
              )}
              <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
            </button>
          ))
        )}
      </div>
      {error && (
        <p role="alert" className="border-t border-zinc-800 px-2.5 py-1.5 text-[11px] text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
