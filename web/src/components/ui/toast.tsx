import { CheckCircle2, Info, X, XCircle } from "lucide-react"
import * as React from "react"
import { cn } from "@/lib/utils"

type ToastKind = "success" | "error" | "info"

interface ToastItem {
  id: number
  text: string
  kind: ToastKind
  duration: number
  leaving?: boolean
}

type NotifyFn = (text: string, isError?: boolean) => void

const ToastContext = React.createContext<{
  notify: NotifyFn
  info: (text: string) => void
} | null>(null)

export function useToast() {
  const ctx = React.useContext(ToastContext)
  if (!ctx) throw new Error("useToast must be used within <ToastProvider>")
  return ctx
}

let seq = 0

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([])
  const timers = React.useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = React.useCallback((id: number) => {
    setToasts((cur) => cur.map((t) => (t.id === id ? { ...t, leaving: true } : t)))
    setTimeout(() => setToasts((cur) => cur.filter((t) => t.id !== id)), 160)
    const tm = timers.current.get(id)
    if (tm) clearTimeout(tm)
    timers.current.delete(id)
  }, [])

  const push = React.useCallback(
    (text: string, kind: ToastKind) => {
      const id = ++seq
      const duration = kind === "error" ? 7000 : 4000
      setToasts((cur) => {
        // De-duplicate identical messages that are still visible.
        const filtered = cur.filter((t) => !(t.text === text && t.kind === kind))
        return [...filtered.slice(-4), { id, text, kind, duration }]
      })
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration)
      )
    },
    [dismiss]
  )

  const value = React.useMemo(
    () => ({
      notify: (text: string, isError = false) => push(text, isError ? "error" : "success"),
      info: (text: string) => push(text, "info"),
    }),
    [push]
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-9 right-3 z-[70] flex w-[360px] max-w-[calc(100vw-1.5rem)] flex-col gap-2"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const Icon = t.kind === "error" ? XCircle : t.kind === "info" ? Info : CheckCircle2
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-md border bg-zinc-900/95 py-2.5 pl-3 pr-8 text-xs shadow-[0_12px_32px_-8px_rgb(0_0_0/0.7)] backdrop-blur",
                t.leaving ? "animate-fade-out" : "animate-slide-in-right",
                t.kind === "error" && "border-red-500/30",
                t.kind === "success" && "border-emerald-500/25",
                t.kind === "info" && "border-zinc-700"
              )}
            >
              <Icon
                className={cn(
                  "mt-px h-3.5 w-3.5 shrink-0",
                  t.kind === "error" && "text-red-400",
                  t.kind === "success" && "text-emerald-400",
                  t.kind === "info" && "text-sky-400"
                )}
              />
              <span className="min-w-0 break-words leading-relaxed text-zinc-200">{t.text}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="absolute right-2 top-2 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="h-3 w-3" />
              </button>
              <span
                className={cn(
                  "absolute bottom-0 left-0 h-px w-full origin-left animate-toast-progress",
                  t.kind === "error" && "bg-red-500/60",
                  t.kind === "success" && "bg-emerald-500/60",
                  t.kind === "info" && "bg-zinc-500/60"
                )}
                style={{ animationDuration: `${t.duration}ms` }}
              />
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
