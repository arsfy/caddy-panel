import { useEffect, useMemo, useRef, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { CornerDownLeft, Search, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Kbd } from "@/components/ui/primitives"

export interface Command {
  id: string
  label: string
  hint?: string
  group: string
  icon: LucideIcon
  keywords?: string
  run: () => void
}

export function CommandPalette({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: Command[]
}) {
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) {
      setQuery("")
      setIndex(0)
    }
  }, [open])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    const terms = q.split(/\s+/)
    return commands.filter((c) => {
      const hay = `${c.label} ${c.hint || ""} ${c.keywords || ""} ${c.group}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [commands, query])

  useEffect(() => setIndex(0), [query])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`)?.scrollIntoView({ block: "nearest" })
  }, [index])

  const run = (c?: Command) => {
    if (!c) return
    onOpenChange(false)
    // Let the dialog close before running navigation side effects.
    setTimeout(c.run, 0)
  }

  let lastGroup = ""

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-[0_24px_64px_-12px_rgb(0_0_0/0.85)] ring-1 ring-white/[0.03] data-[state=open]:animate-slide-up focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <div className="flex items-center gap-2.5 border-b border-zinc-800 px-3">
            <Search className="h-4 w-4 shrink-0 text-zinc-500" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to a site, page or action..."
              className="h-11 flex-1 bg-transparent text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault()
                  setIndex((i) => Math.min(results.length - 1, i + 1))
                } else if (e.key === "ArrowUp") {
                  e.preventDefault()
                  setIndex((i) => Math.max(0, i - 1))
                } else if (e.key === "Enter") {
                  e.preventDefault()
                  run(results[index])
                }
              }}
            />
            <Kbd>esc</Kbd>
          </div>
          <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-1">
            {results.length === 0 && (
              <div className="py-8 text-center text-[11.5px] text-zinc-500">No results for “{query}”</div>
            )}
            {results.map((c, i) => {
              const header = c.group !== lastGroup ? c.group : null
              lastGroup = c.group
              const active = i === index
              return (
                <div key={c.id}>
                  {header && (
                    <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                      {header}
                    </div>
                  )}
                  <button
                    type="button"
                    data-idx={i}
                    onMouseMove={() => setIndex(i)}
                    onClick={() => run(c)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors cursor-pointer",
                      active ? "bg-zinc-800/80 text-zinc-50" : "text-zinc-300"
                    )}
                  >
                    <c.icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-emerald-400" : "text-zinc-500")} />
                    <span className="truncate text-[12px]">{c.label}</span>
                    {c.hint && <span className="truncate font-mono text-[10.5px] text-zinc-500">{c.hint}</span>}
                    {active && <CornerDownLeft className="ml-auto h-3 w-3 shrink-0 text-zinc-500" />}
                  </button>
                </div>
              )
            })}
          </div>
          <div className="flex items-center gap-3 border-t border-zinc-800 bg-zinc-900/40 px-3 py-1.5 text-[10.5px] text-zinc-500">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
            <span className="ml-auto tabular">{results.length} results</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
