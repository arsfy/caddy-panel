import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Lightweight code editor: textarea + synced line-number gutter.
 * Tab inserts a literal tab (Caddyfile convention); Shift+Tab is left to the browser.
 */
export function CodeEditor({
  value,
  onChange,
  className,
  readOnly,
  placeholder,
  minHeight = 480,
}: {
  value: string
  onChange?: (value: string) => void
  className?: string
  readOnly?: boolean
  placeholder?: string
  minHeight?: number
}) {
  const gutterRef = React.useRef<HTMLDivElement>(null)
  const taRef = React.useRef<HTMLTextAreaElement>(null)
  const [activeLine, setActiveLine] = React.useState(1)
  const lineCount = React.useMemo(() => value.split("\n").length, [value])

  const syncCaret = () => {
    const ta = taRef.current
    if (!ta) return
    const line = ta.value.slice(0, ta.selectionStart).split("\n").length
    setActiveLine(line)
  }

  return (
    <div
      className={cn(
        "relative flex overflow-hidden rounded-md border border-zinc-800 bg-zinc-950 font-mono text-[12px] leading-5 transition-colors focus-within:border-emerald-500/50 focus-within:ring-2 focus-within:ring-emerald-500/10",
        className
      )}
      style={{ minHeight }}
    >
      <div
        ref={gutterRef}
        aria-hidden
        className="w-12 shrink-0 select-none overflow-hidden border-r border-zinc-800/80 bg-zinc-900/40 py-2 text-right text-zinc-600 tabular"
      >
        {Array.from({ length: lineCount }).map((_, i) => (
          <div
            key={i}
            className={cn("pr-2.5", i + 1 === activeLine && "text-zinc-300")}
          >
            {i + 1}
          </div>
        ))}
      </div>
      <textarea
        ref={taRef}
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        className="min-w-0 flex-1 resize-none overflow-auto bg-transparent px-3 py-2 text-zinc-200 outline-none placeholder:text-zinc-600 [tab-size:4]"
        onScroll={(e) => {
          if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop
        }}
        onChange={(e) => {
          onChange?.(e.target.value)
          syncCaret()
        }}
        onKeyUp={syncCaret}
        onClick={syncCaret}
        onKeyDown={(e) => {
          if (e.key === "Tab" && !e.shiftKey && !readOnly) {
            e.preventDefault()
            const ta = e.currentTarget
            const start = ta.selectionStart
            const end = ta.selectionEnd
            const next = value.slice(0, start) + "\t" + value.slice(end)
            onChange?.(next)
            requestAnimationFrame(() => {
              ta.selectionStart = ta.selectionEnd = start + 1
            })
          }
        }}
      />
    </div>
  )
}
