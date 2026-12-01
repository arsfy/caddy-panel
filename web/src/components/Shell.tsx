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
  type LucideIcon,
  Plug,
  Settings2,
} from "lucide-react"
import type * as React from "react"
import { Kbd, StatusDot, Tooltip } from "@/components/ui/primitives"
import type { DraftOverview, RuntimeStatus } from "@/lib/types"
import { cn, formatDuration, formatRelative } from "@/lib/utils"

export type NavSection = "overview" | "sites" | "global" | "plugins" | "history"

/* ------------------------------------------------------------------ */
/* Brand                                                              */
/* ------------------------------------------------------------------ */

export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn("relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md", className)}>
      <svg width="100%" height="100%" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
        <title>caddy</title>
        <circle fill="#65d1ff" cx="16" cy="16" r="14" />
        <clipPath id="a">
          <circle cx="16" cy="16" r="14" />
        </clipPath>
        <g clipPath="url(#a)">
          <linearGradient id="b" gradientUnits="userSpaceOnUse" x1="6.497" y1="14.347" x2="25.503" y2="14.347">
            <stop offset="0" stopColor="#b7b7b7" />
            <stop offset=".5" stopColor="#fff" />
            <stop offset="1" stopColor="#b2b2b2" />
          </linearGradient>
          <path
            fill="url(#b)"
            d="M16 7.27c-9.71 0-9.51 7.65-9.51 7.65v6.51l3.93-.1v-6.41c0-3.96 5.39-3.93 5.57-3.93s5.57-.04 5.57 3.93v6.41l3.93.1v-6.51c.01 0 .22-7.65-9.49-7.65"
          />
          <linearGradient id="c" gradientUnits="userSpaceOnUse" x1="8.349" y1="12.268" x2="19.468" y2="17.63">
            <stop offset=".1" stopColor="#323232" />
            <stop offset=".5" stopColor="#636363" />
            <stop offset="1" stopColor="#272727" />
          </linearGradient>
          <path
            fill="url(#c)"
            d="m25.86 21.8-4.65-.12v-6.76c0-.87-.29-1.59-.85-2.15-1.33-1.32-3.79-1.41-4.27-1.42h-.1c-.2 0-2.92 0-4.35 1.42-.57.56-.85 1.28-.85 2.15v6.76l-4.65.12v-6.88c0-.11-.06-3.03 2.19-5.33 1.72-1.77 4.3-2.67 7.67-2.67h.01c3.37 0 5.95.9 7.67 2.67 2.24 2.3 2.19 5.22 2.19 5.34zM15.99 7.63c-3.15 0-5.56.82-7.14 2.45-2.03 2.08-1.99 4.8-1.99 4.83v6.15l3.2-.08v-6.05c0-1.07.36-1.96 1.07-2.66 1.63-1.61 4.62-1.63 4.86-1.62h.02c.2 0 3.22 0 4.86 1.62.71.7 1.07 1.6 1.07 2.66v6.05l3.2.08v-6.14c0-.04.04-2.76-1.99-4.84-1.58-1.62-3.99-2.45-7.15-2.45z"
          />
          <linearGradient id="d" gradientUnits="userSpaceOnUse" x1="7.119" y1="14.588" x2="12.763" y2="14.588">
            <stop offset=".1" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" stopOpacity=".4" />
          </linearGradient>
          <path fill="url(#d)" d="M7.12 20.68v-5.77s-.07-5.44 5.64-6.65c0 0-4.2 2.21-4.2 6.65v5.99z" />
          <linearGradient id="e" gradientUnits="userSpaceOnUse" x1="23.323" y1="20.462" x2="23.154" y2="13.689">
            <stop offset=".1" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <path fill="url(#e)" d="M22.41 13.16h1.65v7.34h-1.65z" />
          <path
            fill="#0ccc06"
            d="M22.98 37.8H9.13c-3.07 0-5.58-2.51-5.58-5.58V25.5c0-3.07 2.51-5.58 5.58-5.58h13.85c3.07 0 5.58 2.51 5.58 5.58v6.72c-.01 3.07-2.52 5.58-5.58 5.58"
          />
          <path
            fill="#337c00"
            d="M23.52 38.16H8.58c-2.97 0-5.39-2.42-5.39-5.39v-7.81c0-2.97 2.42-5.39 5.39-5.39h14.94c2.97 0 5.39 2.42 5.39 5.39v7.81c.01 2.97-2.41 5.39-5.39 5.39M8.58 20.29c-2.57 0-4.67 2.09-4.67 4.67v7.81c0 2.57 2.09 4.67 4.67 4.67h14.94c2.57 0 4.67-2.09 4.67-4.67v-7.81c0-2.57-2.09-4.67-4.67-4.67z"
          />
          <linearGradient id="f" gradientUnits="userSpaceOnUse" x1="5.404" y1="24.084" x2="22.421" y2="23.884">
            <stop offset=".1" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <path
            fill="url(#f)"
            d="M5.98 27.07h-.83v-2.99c.05-.95.68-2.79 2.75-3.01h14.5v.83H7.97c-.78.09-1.34.48-1.69 1.17-.25.5-.29.98-.3 1.05z"
          />
        </g>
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
        <LogoMark />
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
        collapsed ? "w-13" : "w-13 md:w-52"
      )}
    >
      {/* Brand */}
      <div
        className={cn(
          "flex h-11 shrink-0 items-center gap-2 border-b border-zinc-800",
          collapsed ? "justify-center" : "justify-center md:justify-start md:px-3"
        )}
      >
        <LogoMark />
        {!collapsed && (
          <div className="hidden min-w-0 animate-fade-in md:block">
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
              <div className="hidden px-4 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-600 md:block">
                {g.label}
              </div>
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
                  aria-label={it.label}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-7 items-center gap-2.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer",
                    collapsed
                      ? "mx-2 w-9 justify-center"
                      : "mx-2 w-9 justify-center md:w-[calc(100%-1rem)] md:justify-start md:px-2",
                    active ? "bg-zinc-800/80 text-zinc-50" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                  )}
                >
                  {active && <span className="absolute -left-2 top-1.5 bottom-1.5 w-0.5 rounded-r bg-emerald-400" />}
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      active ? "text-emerald-400" : "text-zinc-500 group-hover:text-zinc-300"
                    )}
                  />
                  {!collapsed && <span className="hidden truncate md:block">{it.label}</span>}
                  {!collapsed && (it.count !== undefined || it.dot) && (
                    <span className="ml-auto hidden items-center gap-1.5 md:flex">
                      {it.dot && <StatusDot tone="amber" />}
                      {it.count !== undefined && (
                        <span className="rounded bg-zinc-800/80 px-1 text-[10px] text-zinc-400 tabular">
                          {it.count}
                        </span>
                      )}
                    </span>
                  )}
                  {it.dot && (
                    <StatusDot tone="amber" className={cn("absolute right-1 top-1", !collapsed && "md:hidden")} />
                  )}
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
        <div
          className={cn("flex flex-col items-center gap-2 rounded-md", !collapsed && "md:flex-row md:px-1.5 md:py-1")}
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10.5px] font-semibold uppercase text-zinc-300">
            {username.slice(0, 1)}
          </span>
          {!collapsed && (
            <div className="hidden min-w-0 flex-1 md:block">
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
            "hidden h-6 w-full items-center gap-2 rounded text-[11px] text-zinc-500 transition-colors hover:bg-zinc-900 hover:text-zinc-200 cursor-pointer md:flex",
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

function SBItem({
  icon: Icon,
  children,
  title,
  className,
}: {
  icon?: LucideIcon
  children: React.ReactNode
  title?: string
  className?: string
}) {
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
        <StatusDot
          tone={!online ? "red" : sv?.running ? "emerald" : runtime ? "red" : "zinc"}
          pulse={online && sv?.running}
        />
        <span className={cn(!online ? "text-red-400" : sv?.running ? "text-zinc-300" : "text-zinc-400")}>
          {!online
            ? "Panel API unreachable"
            : sv?.running
              ? "Caddy running"
              : runtime
                ? "Caddy stopped"
                : "Connecting…"}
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
