import * as React from "react"
import {
  Activity,
  Boxes,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Cpu,
  GitBranch,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Plug,
  Settings2,
  type LucideIcon,
} from "lucide-react"
import type { DraftOverview, RuntimeStatus } from "@/lib/types"
import { cn, formatDuration, formatRelative } from "@/lib/utils"
import { Kbd, StatusDot, Tooltip } from "@/components/ui/primitives"

export type NavSection = "overview" | "sites" | "global" | "plugins" | "history"

/* ------------------------------------------------------------------ */
/* Brand                                                              */
/* ------------------------------------------------------------------ */

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-emerald-400 to-emerald-600 text-zinc-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_2px_8px_-2px_rgb(16_185_129/0.5)]",
        className
      )}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 11V8a5 5 0 0 1 10 0v3" />
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M12 15v2" />
      </svg>
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Boot splash                                                        */
/* ------------------------------------------------------------------ */

export function BootSplash({ label = "Initializing control plane" }: { label?: string }) {
  return (
    <div className="grid-bg flex h-screen flex-col items-center justify-center gap-5 bg-zinc-950 animate-fade-in">
      <div className="relative">
        <span className="absolute inset-0 animate-ping rounded-md bg-emerald-500/20" />
        <LogoMark className="h-10 w-10 [&_svg]:h-5 [&_svg]:w-5" />
      </div>
      <div className="flex flex-col items-center gap-2.5">
        <div className="text-[13px] font-semibold text-zinc-200">Caddy Control Plane</div>
        <div className="h-0.5 w-40 overflow-hidden rounded-full bg-zinc-800">
          <div className="h-full w-full origin-left animate-indeterminate bg-emerald-400" />
        </div>
        <div className="text-[11px] text-zinc-500">{label}…</div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Sidebar                                                            */
/* ------------------------------------------------------------------ */

interface NavItem {
  id: NavSection
  label: string
  icon: LucideIcon
  count?: number
  dot?: boolean
}

export function Sidebar({
  nav,
  onNav,
  collapsed,
  onToggleCollapsed,
  draft,
  username,
  onLogout,
}: {
  nav: NavSection
  onNav: (n: NavSection) => void
  collapsed: boolean
  onToggleCollapsed: () => void
  draft: DraftOverview | null
  username: string
  onLogout: () => void
}) {
  const groups: { label: string; items: NavItem[] }[] = [
    {
      label: "Monitor",
      items: [{ id: "overview", label: "Overview", icon: LayoutDashboard }],
    },
    {
      label: "Configure",
      items: [
        {
          id: "sites",
          label: "Sites",
          icon: Globe,
          count: draft?.sites?.length,
          dot: draft?.sites?.some((s) => s.modified || s.isNew) || (draft?.deletedPaths?.length ?? 0) > 0,
        },
        { id: "global", label: "Global & Snippets", icon: Settings2, dot: draft?.mainModified },
      ],
    },
    {
      label: "Operate",
      items: [
        { id: "plugins", label: "Plugins & Builder", icon: Boxes },
        { id: "history", label: "History & Audit", icon: Activity },
      ],
    },
  ]

  return (
    <aside
      className={cn(
        "flex shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 transition-[width] duration-200 ease-out",
        collapsed ? "w-[52px]" : "w-[208px]"
      )}
    >
      {/* Brand */}
      <div className={cn("flex h-11 shrink-0 items-center gap-2.5 border-b border-zinc-800", collapsed ? "justify-center" : "px-3")}>
        <LogoMark />
        {!collapsed && (
          <div className="min-w-0 animate-fade-in">
            <div className="truncate text-[12.5px] font-semibold leading-tight text-zinc-50">Caddy Panel</div>
            <div className="truncate text-[10px] leading-tight text-zinc-500">control plane</div>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 space-y-3 overflow-y-auto overflow-x-hidden py-3">
        {groups.map((g) => (
          <div key={g.label} className="space-y-0.5">
            {!collapsed ? (
              <div className="px-4 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">{g.label}</div>
            ) : (
              <div className="mx-3 mb-1 h-px bg-zinc-800/80" />
            )}
            {g.items.map((it) => {
              const active = nav === it.id
              const Icon = it.icon
              const btn = (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => onNav(it.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-7 items-center gap-2.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer",
                    collapsed ? "mx-2 w-9 justify-center" : "mx-2 w-[calc(100%-1rem)] px-2",
                    active
                      ? "bg-zinc-800/80 text-zinc-50"
                      : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                  )}
                >
                  {active && (
                    <span className="absolute -left-2 top-1.5 bottom-1.5 w-0.5 rounded-r bg-emerald-400" />
                  )}
                  <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-emerald-400" : "text-zinc-500 group-hover:text-zinc-300")} />
                  {!collapsed && <span className="truncate">{it.label}</span>}
                  {!collapsed && (it.count !== undefined || it.dot) && (
                    <span className="ml-auto flex items-center gap-1.5">
                      {it.dot && <StatusDot tone="amber" />}
                      {it.count !== undefined && (
                        <span className="rounded bg-zinc-800/80 px-1 text-[10px] text-zinc-400 tabular">{it.count}</span>
                      )}
                    </span>
                  )}
                  {collapsed && it.dot && <StatusDot tone="amber" className="absolute right-1 top-1" />}
                </button>
              )
              return collapsed ? (
                <Tooltip key={it.id} content={it.label} side="right">
                  {btn}
                </Tooltip>
              ) : (
                btn
              )
            })}
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="shrink-0 space-y-1 border-t border-zinc-800 p-2">
        <div className={cn("flex items-center gap-2 rounded-md", collapsed ? "flex-col" : "px-1.5 py-1")}>
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10.5px] font-semibold uppercase text-zinc-300">
            {username.slice(0, 1)}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] font-medium text-zinc-200">{username}</div>
              <div className="text-[10px] text-zinc-500">administrator</div>
            </div>
          )}
          <Tooltip content="Sign out" side={collapsed ? "right" : "top"}>
            <button
              type="button"
              onClick={onLogout}
              className="rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
        <button
          type="button"
          onClick={onToggleCollapsed}
          className={cn(
            "flex h-6 w-full items-center gap-2 rounded text-[11px] text-zinc-500 transition-colors hover:bg-zinc-900 hover:text-zinc-200 cursor-pointer",
            collapsed ? "justify-center" : "px-2"
          )}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronsRight className="h-3.5 w-3.5" /> : <ChevronsLeft className="h-3.5 w-3.5" />}
          {!collapsed && (
            <>
              Collapse <Kbd className="ml-auto">[</Kbd>
            </>
          )}
        </button>
      </div>
    </aside>
  )
}

/* ------------------------------------------------------------------ */
/* Status bar                                                         */
/* ------------------------------------------------------------------ */

function SBItem({ icon: Icon, children, title, className }: { icon?: LucideIcon; children: React.ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} className={cn("flex items-center gap-1.5 whitespace-nowrap", className)}>
      {Icon && <Icon className="h-3 w-3 text-zinc-600" />}
      {children}
    </span>
  )
}

export function StatusBar({
  runtime,
  draft,
  online,
}: {
  runtime: RuntimeStatus | null
  draft: DraftOverview | null
  online: boolean
}) {
  const sv = runtime?.supervisor
  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 overflow-hidden border-t border-zinc-800 bg-zinc-950 px-3 text-[10.5px] text-zinc-500">
      <SBItem>
        <StatusDot tone={!online ? "red" : sv?.running ? "emerald" : runtime ? "red" : "zinc"} pulse={online && sv?.running} />
        <span className={cn(!online ? "text-red-400" : sv?.running ? "text-zinc-300" : "text-zinc-400")}>
          {!online ? "Panel API unreachable" : sv?.running ? "Caddy running" : runtime ? "Caddy stopped" : "Connecting…"}
        </span>
      </SBItem>
      {sv?.running && (
        <>
          <SBItem icon={Cpu}>
            <span className="font-mono">{sv.caddyVersion}</span>
          </SBItem>
          <SBItem icon={Clock}>up {formatDuration(sv.uptimeSeconds)}</SBItem>
          <SBItem title="Process ID" className="hidden md:flex">
            PID <span className="font-mono text-zinc-400">{sv.pid}</span>
          </SBItem>
          <SBItem icon={Plug} className="hidden lg:flex">
            <span className="font-mono">{sv.adminSocket}</span>
          </SBItem>
        </>
      )}
      <div className="ml-auto flex items-center gap-4">
        {runtime?.operationLock?.locked && (
          <SBItem icon={Lock} className="text-amber-300">
            {runtime.operationLock.operation} · {runtime.operationLock.actor}
          </SBItem>
        )}
        {draft && (
          <SBItem icon={GitBranch}>
            <span className="font-mono">
              rev #{draft.activeRevision} · draft v{draft.draftVersion}
            </span>
            {draft.hasUnpublishedChanges && <span className="text-amber-300">· unpublished</span>}
          </SBItem>
        )}
        {draft?.updatedAt && (
          <SBItem className="hidden xl:flex">
            saved {formatRelative(draft.updatedAt)} by {draft.updatedBy || "—"}
          </SBItem>
        )}
      </div>
    </footer>
  )
}
