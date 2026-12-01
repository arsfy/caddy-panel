import * as React from "react"
import { cn } from "@/lib/utils"

const fieldBase =
  "w-full rounded-md border border-zinc-800 bg-zinc-950/80 text-xs text-zinc-100 placeholder:text-zinc-600 transition-[border-color,box-shadow,background-color] duration-150 hover:border-zinc-700 focus-visible:outline-none focus-visible:border-emerald-500/60 focus-visible:ring-2 focus-visible:ring-emerald-500/15 focus-visible:bg-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn("flex h-7 px-2", fieldBase, className)}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

const parseWords = (text: string, commas: boolean) => {
  const t = (commas ? text.replace(/,/g, " ") : text).trim()
  return t ? t.split(/\s+/) : []
}

/**
 * Text input bound to a list of space-separated words. Keeps the raw text locally
 * so typing separators (spaces / trailing commas) isn't swallowed on re-render.
 */
export function WordsInput({
  value,
  onChange,
  commas = false,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string[] | undefined
  onChange: (words: string[]) => void
  /** Also treat commas as separators. */
  commas?: boolean
}) {
  const words = value || []
  const key = words.join("\u0000")
  const [text, setText] = React.useState(words.join(" "))
  React.useEffect(() => {
    // Resync only when the parent value diverges from what the local text parses to.
    if (parseWords(text, commas).join("\u0000") !== key) setText(words.join(" "))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return (
    <Input
      {...props}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(parseWords(e.target.value, commas))
      }}
    />
  )
}

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn("flex min-h-[72px] px-2 py-1.5 leading-5", fieldBase, className)}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => {
  return (
    <select
      ref={ref}
      className={cn("h-7 cursor-pointer px-2", fieldBase, className)}
      {...props}
    >
      {children}
    </select>
  )
})
Select.displayName = "Select"

/** Compact label + control + optional hint, used throughout dense forms. */
export function Field({
  label,
  hint,
  code,
  className,
  children,
  htmlFor,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  /** Caddy directive name shown as a monospace tag next to the label. */
  code?: string
  className?: string
  children: React.ReactNode
  htmlFor?: string
}) {
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <label
        htmlFor={htmlFor}
        className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400"
      >
        <span className="truncate">{label}</span>
        {code && (
          <code className="whitespace-nowrap rounded bg-zinc-900 px-1 py-px text-[10px] font-normal text-zinc-500">
            {code}
          </code>
        )}
      </label>
      {children}
      {hint && <p className="text-[10.5px] leading-4 text-zinc-600">{hint}</p>}
    </div>
  )
}
