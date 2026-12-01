import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { getInflight, subscribeInflight } from "./api"

/**
 * Bind a keyboard shortcut. `combo` examples: "mod+s", "mod+k", "/", "escape".
 * "mod" maps to ⌘ on macOS and Ctrl elsewhere.
 */
export function useHotkey(
  combo: string,
  handler: (e: KeyboardEvent) => void,
  opts: { enabled?: boolean; allowInInput?: boolean } = {}
) {
  const ref = useRef(handler)
  ref.current = handler
  const { enabled = true, allowInInput = false } = opts

  useEffect(() => {
    if (!enabled) return
    const parts = combo.toLowerCase().split("+")
    const key = parts[parts.length - 1]
    const needMod = parts.includes("mod")
    const needShift = parts.includes("shift")

    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (needMod !== mod) return
      if (needShift !== e.shiftKey) return
      if (e.key.toLowerCase() !== key) return
      const target = e.target as HTMLElement | null
      const inInput =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      if (inInput && !allowInInput && !needMod) return
      e.preventDefault()
      ref.current(e)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [combo, enabled, allowInInput])
}

/** Number of in-flight (non-silent) API requests. */
export function useInflight() {
  return useSyncExternalStore(subscribeInflight, getInflight, getInflight)
}

/** Returns true only after `active` has been true for `delay` ms (avoids flicker). */
export function useDelayed(active: boolean, delay = 150) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!active) {
      setShown(false)
      return
    }
    const t = setTimeout(() => setShown(true), delay)
    return () => clearTimeout(t)
  }, [active, delay])
  return shown
}
