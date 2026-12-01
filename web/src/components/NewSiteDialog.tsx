import { useEffect, useState } from "react"
import { Copy, FileText, Globe, Layers, Network, Plus, Redo2, type LucideIcon } from "lucide-react"
import { api } from "@/lib/api"
import type { DraftOverview, FileDetailResponse, HostDirectory } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import { HostDirectoryPicker } from "./HostDirectoryPicker"

type Mode = "proxy" | "static" | "spa" | "redirect"

const TEMPLATES: { id: Mode; label: string; desc: string; icon: LucideIcon; code: string }[] = [
  { id: "proxy", label: "Reverse proxy", desc: "Forward to an upstream service", icon: Network, code: "bt_proxy" },
  { id: "static", label: "Static files", desc: "Serve a directory", icon: FileText, code: "root + fs" },
  { id: "spa", label: "Single-page app", desc: "Static + index.html fallback", icon: Layers, code: "try_files" },
  { id: "redirect", label: "Redirect", desc: "Send visitors elsewhere", icon: Redo2, code: "redir" },
]

const DEFAULT_TARGET: Record<Mode, string> = {
  proxy: "127.0.0.1:8080",
  redirect: "https://noy.asia",
  static: "",
  spa: "",
}

export function NewSiteDialog({
  open,
  onOpenChange,
  copySourcePath,
  initialName,
  draft,
  onCreated,
  onNotify,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  copySourcePath: string
  initialName: string
  draft: DraftOverview | null
  onCreated: (file: FileDetailResponse) => Promise<void> | void
  onNotify: (msg: string, isError?: boolean) => void
}) {
  const [name, setName] = useState("")
  const [addrs, setAddrs] = useState("")
  const [mode, setMode] = useState<Mode>("proxy")
  const [target, setTarget] = useState(DEFAULT_TARGET.proxy)
  const [hostDirectory, setHostDirectory] = useState<(HostDirectory & { managed: boolean }) | null>(null)
  const [saving, setSaving] = useState(false)
  const isFileSite = mode === "static" || mode === "spa"

  useEffect(() => {
    if (!open) return
    setName(initialName)
    setAddrs("")
    setHostDirectory(null)
    if (!copySourcePath) {
      setMode("proxy")
      setTarget(DEFAULT_TARGET.proxy)
    }
  }, [open, initialName, copySourcePath])

  const fileName = name.trim().replace(/\.caddy$/, "")

  const submit = async () => {
    if (!draft || !name.trim() || saving) return
    setSaving(true)
    try {
      const addresses = addrs
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const created = await api.createSite({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        fileName: name.trim(),
        copyFromPath: copySourcePath || undefined,
        addresses: addresses.length > 0 ? addresses : undefined,
        mode,
        upstream: mode === "proxy" ? target : undefined,
        rootPath: isFileSite && !hostDirectory ? target.trim() || undefined : undefined,
        hostDirectory:
          isFileSite && !copySourcePath && hostDirectory
            ? { root: hostDirectory.root, path: hostDirectory.path }
            : undefined,
        redirectTo: mode === "redirect" ? target : undefined,
      })
      onOpenChange(false)
      await onCreated(created)
      onNotify(`Site ${created.path} created`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create site", true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="max-w-xl">
        <DialogHeader icon={copySourcePath ? Copy : Plus} tone="emerald">
          <DialogTitle>{copySourcePath ? `Duplicate ${copySourcePath}` : "Create site"}</DialogTitle>
          <DialogDescription>
            Saved as <code className="text-zinc-300">sites/*.caddy</code> in the draft and picked up by{" "}
            <code className="text-zinc-300">import sites/*.caddy</code> in the main Caddyfile.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form
            id="new-site-form"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Filename"
                hint={
                  fileName ? (
                    <>
                      → <span className="font-mono text-zinc-400">sites/{fileName}.caddy</span>
                    </>
                  ) : (
                    ".caddy is appended automatically"
                  )
                }
              >
                <Input
                  className="font-mono"
                  placeholder="app.noy.asia"
                  value={name}
                  autoFocus
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field label="Addresses" hint="Comma or space separated · optional">
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-600" />
                  <Input
                    className="pl-7 font-mono"
                    placeholder="app.noy.asia, http://app.noy.asia"
                    value={addrs}
                    onChange={(e) => setAddrs(e.target.value)}
                  />
                </div>
              </Field>
            </div>

            {!copySourcePath && (
              <>
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-zinc-400">Template</div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {TEMPLATES.map((t) => {
                      const active = mode === t.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setMode(t.id)
                            setHostDirectory(null)
                            setTarget(DEFAULT_TARGET[t.id])
                          }}
                          className={cn(
                            "flex h-full flex-col items-start gap-1 rounded-md border p-2 text-left transition-all cursor-pointer",
                            active
                              ? "border-emerald-500/50 bg-emerald-500/[0.07] ring-1 ring-emerald-500/20"
                              : "border-zinc-800 bg-zinc-900/30 hover:border-zinc-700 hover:bg-zinc-900/60"
                          )}
                        >
                          <t.icon className={cn("h-3.5 w-3.5", active ? "text-emerald-400" : "text-zinc-500")} />
                          <span className={cn("text-[11.5px] font-medium", active ? "text-zinc-50" : "text-zinc-300")}>
                            {t.label}
                          </span>
                          <span className="text-[10px] leading-tight text-zinc-500">{t.desc}</span>
                          <code className="mt-auto rounded bg-zinc-900 px-1 text-[9.5px] text-zinc-500">{t.code}</code>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {!hostDirectory && (
                  <Field
                    label={
                      mode === "proxy"
                        ? "Upstream address"
                        : mode === "redirect"
                          ? "Redirect target URL"
                          : "Site root path in Caddy container"
                    }
                    hint={isFileSite ? "Leave blank to use /srv/sites/<site-name>, or pick a host directory below" : undefined}
                  >
                    <Input
                      className="font-mono"
                      placeholder={isFileSite ? `/srv/sites/${fileName || "<site-name>"}` : undefined}
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    />
                  </Field>
                )}
                {isFileSite && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-zinc-400">Host directory</div>
                    <HostDirectoryPicker selected={hostDirectory} onSelect={setHostDirectory} />
                  </div>
                )}
              </>
            )}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" type="submit" form="new-site-form" loading={saving} disabled={!name.trim()}>
            {saving ? "Creating..." : copySourcePath ? "Duplicate site" : "Create site"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
