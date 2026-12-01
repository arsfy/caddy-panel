import type { FileDiff } from "@/lib/types"
import { Badge } from "@/components/ui/primitives"
import { cn } from "@/lib/utils"

export function UnifiedTextDiff({ unified }: { unified: string }) {
  if (!unified || !unified.trim()) {
    return (
      <div className="py-6 text-center text-xs text-zinc-500">
        Identical to base version (no byte differences)
      </div>
    )
  }
  const lines = unified.split("\n")
  return (
    <div className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 font-mono text-[11px] leading-5">
      {lines.map((line, i) => {
        let cls = "text-zinc-300"
        if (line.startsWith("+++") || line.startsWith("---")) {
          cls = "bg-zinc-900/90 text-zinc-400 font-semibold"
        } else if (line.startsWith("@@")) {
          cls = "bg-sky-500/10 text-sky-400"
        } else if (line.startsWith("+")) {
          cls = "bg-emerald-500/12 text-emerald-300"
        } else if (line.startsWith("-")) {
          cls = "bg-red-500/12 text-red-300"
        }
        return (
          <div key={i} className={cn("px-3 whitespace-pre", cls)}>
            {line || " "}
          </div>
        )
      })}
    </div>
  )
}

export function FileDiffList({ diffs }: { diffs: FileDiff[] }) {
  if (!diffs || diffs.length === 0) {
    return (
      <div className="rounded-md border border-zinc-800/80 bg-zinc-950/50 py-8 text-center text-xs text-zinc-500">
        No file changes compared to the active running revision
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {diffs.map((d) => (
        <div key={d.path} className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/60 px-3 py-1.5">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-medium text-zinc-100">{d.path}</span>
              <Badge
                variant={
                  d.status === "added" ? "emerald" : d.status === "deleted" ? "red" : "amber"
                }
              >
                {d.status === "added" ? "Added" : d.status === "deleted" ? "Deleted" : "Modified"}
              </Badge>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-emerald-400">+{d.additions}</span>
              <span className="text-red-400">-{d.deletions}</span>
            </div>
          </div>
          {d.hunks && d.hunks.length > 0 ? (
            <div className="overflow-x-auto font-mono text-[11px] leading-5">
              {d.hunks.map((h, hi) => (
                <div key={hi}>
                  <div className="bg-sky-500/10 px-3 py-0.5 text-sky-400">
                    @@ -{h.oldStart},{h.oldCount} +{h.newStart},{h.newCount} @@
                  </div>
                  {h.lines.map((ln, li) => (
                    <div
                      key={li}
                      className={cn(
                        "grid grid-cols-[44px_44px_16px_1fr] px-2 whitespace-pre",
                        ln.type === "add" && "bg-emerald-500/12 text-emerald-300",
                        ln.type === "del" && "bg-red-500/12 text-red-300",
                        ln.type === "context" && "text-zinc-400"
                      )}
                    >
                      <span className="select-none pr-2 text-right text-zinc-600">
                        {ln.oldLine ?? ""}
                      </span>
                      <span className="select-none pr-2 text-right text-zinc-600">
                        {ln.newLine ?? ""}
                      </span>
                      <span className="select-none text-center">
                        {ln.type === "add" ? "+" : ln.type === "del" ? "-" : " "}
                      </span>
                      <span>{ln.content}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <UnifiedTextDiff unified={d.unified} />
          )}
        </div>
      ))}
    </div>
  )
}
