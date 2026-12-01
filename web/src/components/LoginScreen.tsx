import { ArrowRight, Eye, EyeOff, KeyRound, ShieldCheck, User } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Callout } from "@/components/ui/primitives"
import { api, setCSRFToken } from "@/lib/api"
import { cn } from "@/lib/utils"
import { LogoMark } from "./Shell"

export function LoginScreen({ onAuthenticated }: { onAuthenticated: (username: string) => void }) {
  const [user, setUser] = useState("admin")
  const [pass, setPass] = useState("")
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [shake, setShake] = useState(0)
  const [capsLock, setCapsLock] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pass) return
    setLoading(true)
    setError("")
    try {
      const res = await api.login(user, pass)
      setCSRFToken(res.csrfToken)
      setPass("")
      onAuthenticated(res.username)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed")
      setShake((n) => n + 1)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid-bg relative flex min-h-screen items-center justify-center bg-zinc-950 px-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,var(--color-zinc-950)_70%)]" />
      <div className="relative w-full max-w-90 animate-slide-up">
        <div className="mb-5 flex items-center gap-3">
          <LogoMark className="h-9 w-9 [&_svg]:h-8 [&_svg]:w-8" />
          <div>
            <h1 className="text-[15px] font-semibold text-zinc-50">Caddy Control Panel</h1>
            <p className="text-[11px] text-zinc-500">Sign in to manage sites, revisions and binaries</p>
          </div>
        </div>

        <form
          key={shake}
          onSubmit={submit}
          className={cn(
            "space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.8)] backdrop-blur",
            shake > 0 && "animate-shake"
          )}
        >
          <div className="gap-1 flex flex-col">
            <label htmlFor="login-user" className="text-[11px] font-medium text-zinc-400">
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <Input
                id="login-user"
                className="h-9 pl-8 text-[13px]"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                autoComplete="username"
              />
            </div>
          </div>
          <div className="gap-1 flex flex-col">
            <label htmlFor="login-pass" className="text-[11px] font-medium text-zinc-400">
              Password
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <Input
                id="login-pass"
                type={show ? "text" : "password"}
                className="h-9 pl-8 pr-9 text-[13px]"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                onKeyUp={(e) => setCapsLock(e.getModifierState("CapsLock"))}
                placeholder="Enter admin password"
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShow(!show)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                aria-label={show ? "Hide password" : "Show password"}
                tabIndex={-1}
              >
                {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            {capsLock && <p className="text-[10.5px] text-amber-400">Caps Lock is on</p>}
          </div>

          {error && <Callout tone="red">{error}</Callout>}

          <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!pass}>
            {loading ? "Verifying..." : "Sign in"}
            {!loading && <ArrowRight />}
          </Button>
        </form>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-[10.5px] text-zinc-600">
          <ShieldCheck className="h-3 w-3" /> Session secured with HttpOnly cookie & CSRF token
        </p>
      </div>
    </div>
  )
}
