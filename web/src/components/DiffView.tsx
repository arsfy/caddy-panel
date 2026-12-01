import { useState } from "react"
import { ChevronDown, ChevronRight, FileDiff as FileDiffIcon, GitCompare } from "lucide-react"
import type { FileDiff } from "@/lib/types"
import { Badge, EmptyState } from "@/components/ui/primitives"
import { cn } from "@/lib/utils"

function lineClass(line: string) {
  if (line.startsWith("+++") || line.startsWith("---")) return "bg-zinc-900 text-zinc-500 font-semibold"
  if (line.startsWith("@@")) return "bg-sky-500/[0.07] text-sky-400/90"
  if (line.startsWith("+")) return "bg-emerald-500/[0.09] text-emerald-300"
  if (line.startsWith("-")) return "bg-red-500/[0.09] text-red-300"
  return "text-zinc-400"
}

export function UnifiedTextDiff({ unified, bare }: { unified: string; bare?: boolean }) {
  if (!unified || !unified.trim()) {
    return (
      <div className="py-6 text-center text-[11px] text-zinc-500">
        Identical to base version (no byte differences)
      </div>
    )
  }
  const lines = unified.split("\n")
  return (
    <div
      className={cn(
        "overflow-x-auto bg-zinc-950 font-mono text-[11px] leading-[18px]",
        !bare && "rounded-md border border-zinc-800"
      )}
    >
      {lines.map((line, i) => (
        <div key={i} className={cn("px-3 whitespace-pre", lineClass(line))}>
          {line || " "}
        </div>
      ))}
    </div>
  )
}

/** Tiny GitHub-style +/- ratio bar. */
function ChangeBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions || 1
  const blocks = 5
  const add = Math.round((additions / total) * blocks)
  const del = Math.min(blocks - add, Math.round((deletions / total) * blocks))
  return (
    <span className="flex gap-px">
      {Array.from({ length: blocks }).map((_, i) => (
        <span
          key={i}
          className={cn(
            "h-2 w-2 rounded-[1px]",
            i < add ? "bg-emerald-500" : i < add + del ? "bg-red-500" : "bg-zinc-700"
          )}
        />
      ))}
    </span>
  )
}

function FileDiffCard({ d, defaultOpen }: { d: FileDiff; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="sticky top-0 z-[1] flex w-full items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 text-left backdrop-blur transition-colors hover:bg-zinc-900 cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          )}
          <span className="truncate font-mono text-[11.5px] font-medium text-zinc-100">{d.path}</span>
          <Badge
            variant={d.status === "added" ? "emerald" : d.status === "deleted" ? "red" : "amber"}
          >
            {d.status === "added" ? "Added" : d.status === "deleted" ? "Deleted" : "Modified"}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular">
          <span className="text-emerald-400">+{d.additions}</span>
          <span className="text-red-400">−{d.deletions}</span>
          <ChangeBar additions={d.additions} deletions={d.deletions} />
        </div>
      </button>
      {open &&
        (d.hunks && d.hunks.length > 0 ? (
          <div className="overflow-x-auto font-mono text-[11px] leading-[18px]">
            {d.hunks.map((h, hi) => (
              <div key={hi}>
                <div className="bg-sky-500/[0.07] px-3 py-px text-sky-400/90">
                  @@ -{h.oldStart},{h.oldCount} +{h.newStart},{h.newCount} @@
                </div>
                {h.lines.map((ln, li) => (
                  <div
                    key={li}
                    className={cn(
                      "grid min-w-fit grid-cols-[40px_40px_16px_1fr] whitespace-pre",
                      ln.type === "add" && "bg-emerald-500/[0.09] text-emerald-300",
                      ln.type === "del" && "bg-red-500/[0.09] text-red-300",
                      ln.type === "context" && "text-zinc-400"
                    )}
                  >
                    <span className="select-none border-r border-zinc-800/60 pr-2 text-right text-zinc-600 tabular">
                      {ln.oldLine ?? ""}
                    </span>
                    <span className="select-none border-r border-zinc-800/60 pr-2 text-right text-zinc-600 tabular">
                      {ln.newLine ?? ""}
                    </span>
                    <span className="select-none text-center opacity-70">
                      {ln.type === "add" ? "+" : ln.type === "del" ? "−" : " "}
                    </span>
                    <span className="pr-3">{ln.content}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <UnifiedTextDiff unified={d.unified} bare />
        ))}
    </div>
  )
}

export function FileDiffList({
  diffs,
  emptyLabel = "No file changes compared to the active running revision",
}: {
  diffs: FileDiff[]
  emptyLabel?: string
}) {
  if (!diffs || diffs.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-zinc-800">
        <EmptyState icon={GitCompare} title="No differences" description={emptyLabel} />
      </div>
    )
  }

  const adds = diffs.reduce((a, d) => a + (d.additions || 0), 0)
  const dels = diffs.reduce((a, d) => a + (d.deletions || 0), 0)

  return (
    <div className="space-y-2">
      {diffs.length > 1 && (
        <div className="flex items-center gap-3 text-[11px] text-zinc-500">
          <span className="flex items-center gap-1.5">
            <FileDiffIcon className="h-3.5 w-3.5" />
            {diffs.length} files changed
          </span>
          <span className="font-mono text-emerald-400">+{adds}</span>
          <span className="font-mono text-red-400">−{dels}</span>
        </div>
      )}
      {diffs.map((d) => (
        <FileDiffCard key={d.path} d={d} defaultOpen={diffs.length <= 6} />
      ))}
    </div>
  )
}
