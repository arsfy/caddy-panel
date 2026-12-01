import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as SwitchPrimitive from "@radix-ui/react-switch"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "./button"

/* ------------------------------------------------------------------ */
/* Badge                                                              */
/* ------------------------------------------------------------------ */

export type BadgeVariant = "default" | "emerald" | "amber" | "red" | "zinc" | "sky" | "violet"

const badgeStyles: Record<BadgeVariant, string> = {
  default: "bg-zinc-800 text-zinc-200 border-zinc-700",
  emerald: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
  amber: "bg-amber-500/10 text-amber-300 border-amber-500/25",
  red: "bg-red-500/10 text-red-400 border-red-500/25",
  zinc: "bg-zinc-900 text-zinc-400 border-zinc-800",
  sky: "bg-sky-500/10 text-sky-300 border-sky-500/25",
  violet: "bg-violet-500/10 text-violet-300 border-violet-500/25",
}

export function Badge({
  className,
  variant = "default",
  dot,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: BadgeVariant
  dot?: boolean
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1 rounded border px-1.5 text-[10.5px] font-medium leading-none whitespace-nowrap [&_svg]:size-3",
        badgeStyles[variant],
        className
      )}
      {...props}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {props.children}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Status dot                                                         */
/* ------------------------------------------------------------------ */

export function StatusDot({
  tone = "zinc",
  pulse,
  className,
}: {
  tone?: "emerald" | "amber" | "red" | "zinc" | "sky"
  pulse?: boolean
  className?: string
}) {
  const color = {
    emerald: "bg-emerald-400 text-emerald-400/40",
    amber: "bg-amber-400 text-amber-400/40",
    red: "bg-red-400 text-red-400/40",
    zinc: "bg-zinc-500 text-zinc-500/40",
    sky: "bg-sky-400 text-sky-400/40",
  }[tone]
  return (
    <span
      className={cn(
        "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
        color,
        pulse && "animate-pulse-dot",
        className
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Switch                                                             */
/* ------------------------------------------------------------------ */

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-emerald-500 data-[state=unchecked]:bg-zinc-700",
      className
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb className="pointer-events-none block h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-200 data-[state=checked]:translate-x-3 data-[state=unchecked]:translate-x-0.5 data-[state=unchecked]:bg-zinc-300" />
  </SwitchPrimitive.Root>
))
Switch.displayName = "Switch"

/* ------------------------------------------------------------------ */
/* Dialog                                                             */
/* ------------------------------------------------------------------ */

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { hideClose?: boolean }
>(({ className, children, hideClose, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "fixed left-1/2 top-1/2 z-50 flex max-h-[88vh] w-[calc(100vw-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-[0_24px_64px_-12px_rgb(0_0_0/0.8)] ring-1 ring-white/[0.03] focus:outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out",
        className
      )}
      {...props}
    >
      {children}
      {!hideClose && (
        <DialogPrimitive.Close
          className="absolute right-3 top-3 rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          aria-label="Close"
        >
          <X className="h-3.5 w-3.5" />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
))
DialogContent.displayName = "DialogContent"

export function DialogHeader({
  className,
  icon: Icon,
  tone = "zinc",
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  icon?: LucideIcon
  tone?: "zinc" | "emerald" | "amber" | "red"
}) {
  const toneCls = {
    zinc: "bg-zinc-900 text-zinc-300 border-zinc-800",
    emerald: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    amber: "bg-amber-500/10 text-amber-300 border-amber-500/25",
    red: "bg-red-500/10 text-red-400 border-red-500/25",
  }[tone]
  return (
    <div
      className={cn(
        "flex shrink-0 items-start gap-3 border-b border-zinc-800/80 px-4 py-3 pr-10",
        className
      )}
      {...props}
    >
      {Icon && (
        <span
          className={cn(
            "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
            toneCls
          )}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
    </div>
  )
}

export function DialogBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto px-4 py-3", className)} {...props} />
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-end gap-2 border-t border-zinc-800/80 bg-zinc-900/30 px-4 py-2.5",
        className
      )}
      {...props}
    />
  )
}

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("truncate text-[13px] font-semibold text-zinc-100", className)}
    {...props}
  />
))
DialogTitle.displayName = "DialogTitle"

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-[11.5px] leading-relaxed text-zinc-400", className)}
    {...props}
  />
))
DialogDescription.displayName = "DialogDescription"

/** Small confirm dialog for destructive / guarded actions. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "red",
  icon = AlertTriangle,
  loading,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  description?: React.ReactNode
  confirmLabel?: React.ReactNode
  cancelLabel?: React.ReactNode
  tone?: "red" | "amber" | "emerald"
  icon?: LucideIcon
  loading?: boolean
  onConfirm: () => void | Promise<void>
  children?: React.ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader icon={icon} tone={tone}>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children && <DialogBody>{children}</DialogBody>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            size="sm"
            variant={tone === "red" ? "danger" : "default"}
            loading={loading}
            onClick={() => void onConfirm()}
            autoFocus
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ */
/* Tabs                                                               */
/* ------------------------------------------------------------------ */

export const Tabs = TabsPrimitive.Root
export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn("flex h-8 items-center gap-0.5 border-b border-zinc-800", className)}
    {...props}
  />
))
TabsList.displayName = "TabsList"

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "relative -mb-px inline-flex h-8 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-2.5 text-xs font-medium text-zinc-500 transition-colors cursor-pointer hover:text-zinc-200 data-[state=active]:border-emerald-400 data-[state=active]:text-zinc-100 [&_svg]:size-3.5",
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = "TabsTrigger"

export const TabsContent = TabsPrimitive.Content

/* ------------------------------------------------------------------ */
/* Segmented control                                                  */
/* ------------------------------------------------------------------ */

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  size = "sm",
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: React.ReactNode; icon?: LucideIcon; disabled?: boolean; hint?: string }[]
  className?: string
  size?: "sm" | "xs"
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center rounded-md border border-zinc-800 bg-zinc-900/60 p-0.5",
        className
      )}
    >
      {options.map((o) => {
        const active = o.value === value
        const Icon = o.icon
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={o.disabled}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded font-medium transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40",
              size === "sm" ? "h-6 px-2 text-[11px]" : "h-5 px-1.5 text-[10.5px]",
              active
                ? "bg-zinc-800 text-zinc-50 shadow-[0_1px_2px_rgb(0_0_0/0.4)] ring-1 ring-zinc-700/60"
                : "text-zinc-500 hover:text-zinc-200"
            )}
          >
            {Icon && <Icon className="h-3 w-3" />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Tooltip                                                            */
/* ------------------------------------------------------------------ */

export const TooltipProvider = TooltipPrimitive.Provider

export function Tooltip({
  content,
  side = "top",
  children,
  delay,
}: {
  content: React.ReactNode
  side?: "top" | "right" | "bottom" | "left"
  children: React.ReactNode
  delay?: number
}) {
  if (!content) return <>{children}</>
  return (
    <TooltipPrimitive.Root delayDuration={delay}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className="z-[60] max-w-xs rounded border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 shadow-lg data-[state=delayed-open]:animate-fade-in data-[state=instant-open]:animate-fade-in"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

/* ------------------------------------------------------------------ */
/* Loading indicators                                                 */
/* ------------------------------------------------------------------ */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-3.5 w-3.5 animate-spin text-emerald-400", className)} />
}

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("skeleton rounded", className)} {...props} />
}

/** Indeterminate progress bar (thin, sits at the top of a container). */
export function ProgressBar({ active, className }: { active: boolean; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none h-0.5 w-full overflow-hidden transition-opacity duration-300",
        active ? "opacity-100" : "opacity-0",
        className
      )}
    >
      <div className="h-full w-full origin-left animate-indeterminate bg-gradient-to-r from-emerald-500/0 via-emerald-400 to-emerald-500/0" />
    </div>
  )
}

/** Centered loading state with label. */
export function LoadingState({
  label = "Loading...",
  className,
}: {
  label?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-[120px] flex-col items-center justify-center gap-2.5 text-[11px] text-zinc-500 animate-fade-in",
        className
      )}
    >
      <div className="relative h-6 w-6">
        <div className="absolute inset-0 rounded-full border-2 border-zinc-800" />
        <div className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-emerald-400" />
      </div>
      <span>{label}</span>
    </div>
  )
}

/** Skeleton rows for lists/tables. */
export function SkeletonRows({
  rows = 6,
  className,
  dense,
}: {
  rows?: number
  className?: string
  dense?: boolean
}) {
  return (
    <div className={cn("divide-y divide-zinc-900", className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className={cn("flex items-center gap-3 px-3", dense ? "py-2" : "py-3")}
          style={{ opacity: 1 - i * (0.7 / rows) }}
        >
          <Skeleton className="h-3 w-3 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-2.5" style={{ width: `${45 + ((i * 17) % 35)}%` }} />
            {!dense && <Skeleton className="h-2 w-1/3" />}
          </div>
          <Skeleton className="h-3 w-10" />
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Layout helpers                                                     */
/* ------------------------------------------------------------------ */

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-10 text-center animate-fade-in",
        className
      )}
    >
      {Icon && (
        <div className="mb-1 flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/60 text-zinc-500">
          <Icon className="h-4 w-4" />
        </div>
      )}
      <div className="text-xs font-medium text-zinc-300">{title}</div>
      {description && <div className="max-w-sm text-[11px] leading-relaxed text-zinc-500">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/** Bordered panel with an optional compact header bar. */
export function Panel({
  title,
  icon: Icon,
  description,
  actions,
  children,
  className,
  bodyClassName,
  flush,
}: {
  title?: React.ReactNode
  icon?: LucideIcon
  description?: React.ReactNode
  actions?: React.ReactNode
  children?: React.ReactNode
  className?: string
  bodyClassName?: string
  /** Remove body padding (for tables / lists). */
  flush?: boolean
}) {
  return (
    <section
      className={cn(
        "overflow-hidden rounded-lg border border-zinc-800/90 bg-zinc-900/25",
        className
      )}
    >
      {(title || actions) && (
        <header className="flex min-h-9 items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/40 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-zinc-500" />}
            <div className="min-w-0">
              <h3 className="truncate text-[11.5px] font-semibold text-zinc-200">{title}</h3>
              {description && (
                <p className="truncate text-[10.5px] text-zinc-500">{description}</p>
              )}
            </div>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={cn(!flush && "p-3", bodyClassName)}>{children}</div>
    </section>
  )
}

/** Inline callout / alert banner. */
export function Callout({
  tone = "zinc",
  icon,
  title,
  children,
  action,
  className,
}: {
  tone?: "zinc" | "emerald" | "amber" | "red" | "sky"
  icon?: LucideIcon | null
  title?: React.ReactNode
  children?: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  const styles = {
    zinc: "border-zinc-800 bg-zinc-900/50 text-zinc-300 [&_.ci]:text-zinc-500",
    emerald: "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200 [&_.ci]:text-emerald-400",
    amber: "border-amber-500/25 bg-amber-500/[0.07] text-amber-100 [&_.ci]:text-amber-400",
    red: "border-red-500/25 bg-red-500/[0.07] text-red-200 [&_.ci]:text-red-400",
    sky: "border-sky-500/25 bg-sky-500/[0.07] text-sky-100 [&_.ci]:text-sky-400",
  }[tone]
  const DefaultIcon = {
    zinc: Info,
    sky: Info,
    emerald: CheckCircle2,
    amber: AlertTriangle,
    red: XCircle,
  }[tone]
  const Icon = icon === null ? null : icon || DefaultIcon
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3 py-2 text-[11.5px] leading-relaxed animate-fade-in",
        styles,
        className
      )}
    >
      {Icon && <Icon className="ci mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={cn(title && "mt-0.5 opacity-90")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded border border-zinc-700/80 bg-zinc-800/80 px-1 text-[10px] font-medium leading-none text-zinc-400",
        className
      )}
    >
      {children}
    </kbd>
  )
}

/** Key / value stat cell for dense summary strips. */
export function Stat({
  label,
  value,
  sub,
  icon: Icon,
  loading,
  className,
}: {
  label: React.ReactNode
  value: React.ReactNode
  sub?: React.ReactNode
  icon?: LucideIcon
  loading?: boolean
  className?: string
}) {
  return (
    <div className={cn("min-w-0 px-3 py-2.5", className)}>
      <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </div>
      {loading ? (
        <Skeleton className="mt-1.5 h-4 w-20" />
      ) : (
        <div className="mt-1 truncate text-[15px] font-semibold tabular text-zinc-100">{value}</div>
      )}
      {sub && !loading && <div className="mt-0.5 truncate text-[10.5px] text-zinc-500">{sub}</div>}
    </div>
  )
}

/** Section heading used inside long forms. */
export function SectionTitle({
  title,
  description,
  actions,
  className,
  id,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  id?: string
}) {
  return (
    <div id={id} className={cn("flex items-end justify-between gap-3 pb-2", className)}>
      <div className="min-w-0">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{title}</h3>
        {description && <p className="mt-0.5 text-[10.5px] text-zinc-600">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  )
}
