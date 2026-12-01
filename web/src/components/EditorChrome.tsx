import { FileCode2, GitCompare, Loader2, RotateCcw, Save, Sliders } from "lucide-react"
import type * as React from "react"
import { Button } from "@/components/ui/button"
import { Kbd, Segmented } from "@/components/ui/primitives"
import { cn, modKey } from "@/lib/utils"

export type EditorMode = "visual" | "raw" | "diff"

export function EditorToolbar({
  icon,
  title,
  subtitle,
  badges,
  mode,
  onModeChange,
  switching,
  actions,
  diffCount,
}: {
  icon?: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  badges?: React.ReactNode
  mode: EditorMode
  onModeChange: (m: EditorMode) => void
  switching?: boolean
  actions?: React.ReactNode
  diffCount?: number
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-zinc-800 bg-zinc-950 px-4 py-2">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate font-mono text-[13px] font-semibold text-zinc-50">{title}</h2>
            {badges}
          </div>
          {subtitle && <div className="truncate text-[10.5px] text-zinc-500">{subtitle}</div>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1.5">
          {switching && <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />}
          <Segmented<EditorMode>
            value={mode}
            onChange={onModeChange}
            options={[
              { value: "visual", label: "Visual", icon: Sliders, hint: "Structured form editor" },
              { value: "raw", label: "Raw", icon: FileCode2, hint: "Edit the Caddyfile source" },
              {
                value: "diff",
                label: diffCount ? `Diff · ${diffCount}` : "Diff",
                icon: GitCompare,
                hint: "Compare with the active revision",
              },
            ]}
          />
        </div>
        {actions && <div className="mx-1 h-4 w-px bg-zinc-800" />}
        {actions}
      </div>
    </div>
  )
}

/** Sticky bottom bar shown when there are unsaved local edits. */
export function UnsavedBar({
  visible,
  saving,
  onSave,
  onDiscard,
  label = "You have unsaved changes",
}: {
  visible: boolean
  saving: boolean
  onSave: () => void
  onDiscard: () => void
  label?: string
}) {
  if (!visible) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-amber-500/30 bg-zinc-900/95 py-1.5 pl-3 pr-1.5 shadow-[0_16px_40px_-8px_rgb(0_0_0/0.8)] backdrop-blur animate-slide-up">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400/60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
        </span>
        <span className="text-xs text-zinc-200">{label}</span>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" disabled={saving} onClick={onDiscard}>
            <RotateCcw /> Discard
          </Button>
          <Button size="sm" loading={saving} onClick={onSave}>
            <Save /> {saving ? "Saving..." : "Save to Draft"}
            {!saving && (
              <Kbd className="ml-0.5 border-emerald-700/50 bg-emerald-600/40 text-emerald-950">{modKey}S</Kbd>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function SaveButton({ saving, dirty, onClick }: { saving: boolean; dirty: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={dirty ? "default" : "secondary"}
      loading={saving}
      onClick={onClick}
      title={`Save to draft (${modKey}+S)`}
      className={cn(!dirty && "text-zinc-300")}
    >
      <Save />
      {saving ? "Saving..." : "Save"}
    </Button>
  )
}

/** One row in the dense "base directives" settings list. */
export function SettingRow({
  title,
  code,
  description,
  control,
  children,
}: {
  title: string
  code?: string
  description?: string
  control?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 px-3 py-2.5 md:grid-cols-[260px_1fr]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-zinc-200">
            {title}
            {code && (
              <code className="whitespace-nowrap rounded bg-zinc-900 px-1 py-px text-[10px] font-normal text-zinc-500">
                {code}
              </code>
            )}
          </div>
          {description && <p className="mt-0.5 text-[10.5px] leading-4 text-zinc-500">{description}</p>}
        </div>
        <div className="md:hidden">{control}</div>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <div className="hidden w-7 shrink-0 md:block">{control}</div>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  )
}
