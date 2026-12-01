import { useEffect, useMemo, useState } from "react"
import { Copy, FileText, Globe, Layers, Network, Plus, Redo2, RotateCcw, type LucideIcon } from "lucide-react"
import { api } from "@/lib/api"
import type { DraftOverview, FileDetailResponse, HostDirectory, ReverseProxyView } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import {
  Badge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import { HostDirectoryPicker } from "./HostDirectoryPicker"
import { ProxyRulesEditor } from "./ProxyEditor"

type Mode = "proxy" | "static" | "spa" | "redirect"

const TEMPLATES: { id: Mode; label: string; desc: string; icon: LucideIcon; code: string }[] = [
  { id: "proxy", label: "Reverse proxy", desc: "Forward to an upstream service", icon: Network, code: "reverse_proxy" },
  { id: "static", label: "Static files", desc: "Serve a directory", icon: FileText, code: "root + fs" },
  { id: "spa", label: "Single-page app", desc: "Static + index.html fallback", icon: Layers, code: "try_files" },
  { id: "redirect", label: "Redirect", desc: "Send visitors elsewhere", icon: Redo2, code: "redir" },
]

const DEFAULT_PROXY: ReverseProxyView = { upstreams: ["127.0.0.1:8080"] }

const splitAddresses = (text: string) =>
  text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)

/**
 * Derive a site filename from a Caddy site address:
 *   https://App.Example.com:8443/path → app.example.com-8443
 *   *.example.com                     → wildcard.example.com
 *   :8080                             → port-8080
 */
export function fileNameFromAddress(address: string): string {
  let host = address.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split("/")[0]
  let port = ""
  const m = host.match(/^(.*):(\d+)$/)
  if (m) {
    host = m[1]
    port = m[2]
  }
  host = host.replace(/^\[|\]$/g, "").replace(/^\*\./, "wildcard.").replace(/^\*$/, "wildcard")
  let name = host || (port ? `port-${port}` : "")
  if (host && port && port !== "80" && port !== "443") name += `-${port}`
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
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
  const [addrs, setAddrs] = useState("")
  const [name, setName] = useState("")
  const [nameTouched, setNameTouched] = useState(false)
  const [mode, setMode] = useState<Mode>("proxy")
  const [proxy, setProxy] = useState<ReverseProxyView>(DEFAULT_PROXY)
  const [rootPath, setRootPath] = useState("")
  const [redirectTo, setRedirectTo] = useState("")
  const [hostDirectory, setHostDirectory] = useState<(HostDirectory & { managed: boolean }) | null>(null)
  const [saving, setSaving] = useState(false)
  const isFileSite = mode === "static" || mode === "spa"

  useEffect(() => {
    if (!open) return
    setAddrs("")
    setName(initialName)
    setNameTouched(false)
    setHostDirectory(null)
    if (!copySourcePath) {
      setMode("proxy")
      setProxy(DEFAULT_PROXY)
      setRootPath("")
      setRedirectTo("")
    }
  }, [open, initialName, copySourcePath])

  const addressList = useMemo(() => splitAddresses(addrs), [addrs])
  const derivedName = addressList[0] ? fileNameFromAddress(addressList[0]) : ""

  // Keep the filename in sync with the first address until the user edits it.
  useEffect(() => {
    if (!nameTouched) setName(derivedName || initialName)
  }, [derivedName, nameTouched, initialName])

  const fileName = name.trim().replace(/^sites\//, "").replace(/\.caddy$/, "")
  const targetPath = fileName ? `sites/${fileName}.caddy` : ""
  const nameError = !fileName
    ? ""
    : /[/\\]|\.\./.test(fileName)
      ? "Filename cannot contain slashes or '..'"
      : (draft?.sites || []).some((s) => s.path === targetPath)
        ? `${targetPath} already exists in the draft`
        : ""

  const proxyInvalid = !copySourcePath && mode === "proxy" && (proxy.upstreams || []).length === 0
  const redirectInvalid = !copySourcePath && mode === "redirect" && !/^(https?:\/\/[^/\s]+|\/)\S*$/i.test(redirectTo.trim())
  const canSubmit = !!draft && !!fileName && !nameError && !proxyInvalid && !redirectInvalid && !saving

  const submit = async () => {
    if (!canSubmit || !draft) return
    setSaving(true)
    try {
      const created = await api.createSite({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        fileName,
        copyFromPath: copySourcePath || undefined,
        addresses: addressList.length > 0 ? addressList : undefined,
        mode,
        upstream: mode === "proxy" ? (proxy.upstreams || []).join(" ") : undefined,
        proxy: mode === "proxy" && !copySourcePath ? proxy : undefined,
        rootPath: isFileSite && !hostDirectory ? rootPath.trim() || undefined : undefined,
        hostDirectory:
          isFileSite && !copySourcePath && hostDirectory
            ? { root: hostDirectory.root, path: hostDirectory.path }
            : undefined,
        redirectTo: mode === "redirect" ? redirectTo.trim() : undefined,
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
      <DialogContent className="max-w-2xl">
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
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            {/* 1. Addresses */}
            <Field
              label="Site addresses"
              hint="Comma or space separated. Bare domains get automatic HTTPS; prefix with http:// for plain HTTP."
            >
              <div className="relative">
                <Globe className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <Input
                  className="h-8 pl-8 font-mono text-[12.5px]"
                  placeholder="app.example.com, http://app.example.com"
                  value={addrs}
                  autoFocus
                  onChange={(e) => setAddrs(e.target.value)}
                />
              </div>
              {addressList.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {addressList.map((a, i) => (
                    <Badge key={i} variant={a.startsWith("http://") ? "amber" : "emerald"} className="font-mono">
                      {a.startsWith("http://") ? "HTTP" : "HTTPS"} · {a.replace(/^https?:\/\//, "")}
                    </Badge>
                  ))}
                </div>
              )}
            </Field>

            {/* 2. Filename */}
            <Field
              label={
                <span className="flex items-center gap-1.5">
                  Filename
                  {!nameTouched && derivedName ? (
                    <Badge variant="sky" className="h-4 px-1 text-[9.5px]">
                      auto from address
                    </Badge>
                  ) : null}
                </span>
              }
              hint={
                nameError ? (
                  <span className="text-red-400">{nameError}</span>
                ) : targetPath ? (
                  <>
                    → <span className="font-mono text-zinc-400">{targetPath}</span>
                  </>
                ) : (
                  "Derived from the first address; .caddy is appended automatically"
                )
              }
            >
              <div className="flex gap-1.5">
                <Input
                  className={cn("font-mono", nameError && "border-red-500/50")}
                  placeholder="app.example.com"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    setNameTouched(true)
                  }}
                />
                {nameTouched && derivedName && name !== derivedName && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Use the name derived from the first address"
                    onClick={() => setNameTouched(false)}
                  >
                    <RotateCcw /> Auto
                  </Button>
                )}
              </div>
            </Field>

            {!copySourcePath && (
              <>
                {/* 3. Template */}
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

                {/* 4. Template options */}
                <div key={mode} className="animate-fade-in">
                  {mode === "proxy" && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-zinc-400">Reverse proxy rules</div>
                      <div className="rounded-md border border-zinc-800 p-3">
                        <ProxyRulesEditor value={proxy} onChange={setProxy} showImports={false} />
                      </div>
                      {proxyInvalid && <p className="text-[10.5px] text-red-400">At least one upstream is required</p>}
                    </div>
                  )}

                  {mode === "redirect" && (
                    <Field
                      label="Redirect target URL"
                      hint={
                        redirectInvalid && redirectTo.trim() ? (
                          <span className="text-red-400">Enter an absolute URL (https://…) or a path starting with /</span>
                        ) : (
                          "Issued as a 302 redirect; change the status later in the editor"
                        )
                      }
                    >
                      <Input
                        className="font-mono"
                        placeholder="https://example.com{uri}"
                        value={redirectTo}
                        onChange={(e) => setRedirectTo(e.target.value)}
                      />
                    </Field>
                  )}

                  {isFileSite && (
                    <div className="space-y-3">
                      {!hostDirectory && (
                        <Field
                          label="Site root path in Caddy container"
                          hint="Leave blank to use /srv/sites/<site-name>, or pick a host directory below"
                        >
                          <Input
                            className="font-mono"
                            placeholder={`/srv/sites/${fileName || "<site-name>"}`}
                            value={rootPath}
                            onChange={(e) => setRootPath(e.target.value)}
                          />
                        </Field>
                      )}
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-zinc-400">Host directory</div>
                        <HostDirectoryPicker selected={hostDirectory} onSelect={setHostDirectory} />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" type="submit" form="new-site-form" loading={saving} disabled={!canSubmit}>
            {saving ? "Creating..." : copySourcePath ? "Duplicate site" : "Create site"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
