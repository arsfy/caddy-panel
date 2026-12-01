import { ArrowDownUp, Globe, Plus, Search, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge, EmptyState, Kbd, Segmented, SkeletonRows, StatusDot, Tooltip } from "@/components/ui/primitives"
import { useHotkey } from "@/lib/hooks"
import type { SiteSummary } from "@/lib/types"
import { cn } from "@/lib/utils"

type Filter = "all" | "changed" | "disabled"

export function SiteList({
  className,
  sites,
  deletedPaths,
  loading,
  selectedPath,
  onSelect,
  onNew,
  onTransfer,
}: {
  className?: string
  sites: SiteSummary[]
  deletedPaths: string[]
  loading: boolean
  selectedPath: string
  onSelect: (path: string) => void
  onNew: () => void
  /** Open the import / export dialog. */
  onTransfer?: () => void
}) {
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useHotkey("/", () => searchRef.current?.focus())

  const changedCount = sites.filter((s) => s.modified || s.isNew).length + deletedPaths.length
  const disabledCount = sites.filter((s) => s.disabled).length

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sites.filter((s) => {
      if (filter === "changed" && !(s.modified || s.isNew)) return false
      if (filter === "disabled" && !s.disabled) return false
      if (!q) return true
      return s.name.toLowerCase().includes(q) || (s.addresses || []).some((a) => a.toLowerCase().includes(q))
    })
  }, [sites, query, filter])

  // Keep the selected row visible.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(selectedPath)}"]`)
    el?.scrollIntoView({ block: "nearest" })
  }, [selectedPath])

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    e.preventDefault()
    const idx = filtered.findIndex((s) => s.path === selectedPath)
    const next = e.key === "ArrowDown" ? Math.min(filtered.length - 1, idx + 1) : Math.max(0, idx - 1)
    if (filtered[next]) onSelect(filtered[next].path)
  }

  return (
    <aside
      className={cn(
        "flex min-w-0 flex-1 flex-col border-zinc-800 bg-zinc-950 lg:w-[280px] lg:flex-none lg:border-r",
        className
      )}
    >
      <div className="space-y-2 border-b border-zinc-800 p-2">
        <div className="flex items-center justify-between pl-1">
          <span className="text-[11.5px] font-semibold text-zinc-200">
            Site files <span className="font-normal text-zinc-500 tabular">{sites.length}</span>
          </span>
          <span className="flex items-center gap-1">
            {onTransfer && (
              <Tooltip content="Import / export all site configs">
                <Button size="icon-xs" variant="ghost" aria-label="Import / export configuration" onClick={onTransfer}>
                  <ArrowDownUp />
                </Button>
              </Tooltip>
            )}
            <Button size="xs" onClick={onNew}>
              <Plus /> New site
            </Button>
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <Input
            ref={searchRef}
            className="pl-7 pr-7"
            placeholder="Filter domain or filename"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("")
                e.currentTarget.blur()
              }
              if (e.key === "ArrowDown") {
                e.preventDefault()
                listRef.current?.focus()
                if (filtered[0] && !filtered.some((s) => s.path === selectedPath)) onSelect(filtered[0].path)
              }
            }}
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              aria-label="Clear filter"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            <Kbd className="absolute right-1.5 top-1/2 -translate-y-1/2">/</Kbd>
          )}
        </div>
        <Segmented<Filter>
          className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
          size="xs"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All ${sites.length}` },
            { value: "changed", label: `Changed ${changedCount}` },
            { value: "disabled", label: `Disabled ${disabledCount}` },
          ]}
        />
      </div>

      <div
        ref={listRef}
        tabIndex={0}
        onKeyDown={onListKey}
        className="min-h-0 flex-1 overflow-y-auto py-1 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-emerald-500/30"
        role="listbox"
        aria-label="Site files"
      >
        {loading && sites.length === 0 ? (
          <SkeletonRows rows={10} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Globe}
            title={sites.length === 0 ? "No sites yet" : "No matches"}
            description={sites.length === 0 ? "Create your first site file." : "Try a different filter."}
          />
        ) : (
          filtered.map((s) => {
            const active = selectedPath === s.path
            const tone = s.parseError ? "red" : s.disabled ? "zinc" : "emerald"
            return (
              <button
                key={s.path}
                data-path={s.path}
                type="button"
                role="option"
                aria-selected={active}
                tabIndex={-1}
                onClick={() => onSelect(s.path)}
                className={cn(
                  "group relative flex w-full items-start gap-2 px-3 py-1.5 text-left transition-colors cursor-pointer",
                  active ? "bg-zinc-800/70" : "hover:bg-zinc-900/70"
                )}
              >
                {active && <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-emerald-400" />}
                <StatusDot tone={tone} className="mt-[5px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "truncate font-mono text-[11.5px] font-medium",
                        s.disabled ? "text-zinc-500" : active ? "text-zinc-50" : "text-zinc-200"
                      )}
                    >
                      {s.name}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      {s.isNew && (
                        <Badge variant="emerald" className="h-4 px-1 text-[9.5px]">
                          new
                        </Badge>
                      )}
                      {s.modified && !s.isNew && (
                        <Tooltip content="Modified in draft">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                        </Tooltip>
                      )}
                      {s.blockCount > 1 && (
                        <span className="rounded bg-zinc-800 px-1 text-[9.5px] text-zinc-400 tabular">
                          {s.blockCount}×
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-zinc-500">
                    {(s.addresses || []).slice(0, 2).join(", ") || <span className="text-zinc-700">no address</span>}
                    {(s.addresses?.length ?? 0) > 2 ? ` +${s.addresses.length - 2}` : ""}
                  </div>
                </div>
              </button>
            )
          })
        )}

        {filter !== "disabled" && deletedPaths.length > 0 && !query && (
          <div className="mt-1 border-t border-zinc-900 pt-1">
            <div className="px-3 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
              Deleted in draft
            </div>
            {deletedPaths.map((p) => (
              <div
                key={p}
                className="flex items-center gap-2 px-3 py-1 font-mono text-[11px] text-zinc-600 line-through"
              >
                <StatusDot tone="red" />
                {p.replace(/^sites\//, "")}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-zinc-800 px-3 py-1 text-[10px] text-zinc-600">
        <span className="tabular">{filtered.length} shown</span>
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
      </div>
    </aside>
  )
}
