import { useCallback, useEffect, useState } from "react"
import {
  Activity,
  AlertTriangle,
  Boxes,
  Globe,
  LogOut,
  Plus,
  RotateCcw,
  Search,
  Server,
  Settings2,
  Shield,
  UploadCloud,
} from "lucide-react"
import { api, setCSRFToken } from "@/lib/api"
import type {
  DraftOverview,
  FileDetailResponse,
  GlobalFileView,
  HostDirectory,
  RuntimeStatus,
  SiteFileView,
} from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import { GlobalEditor } from "@/components/GlobalEditor"
import { HostDirectoryPicker } from "@/components/HostDirectoryPicker"
import { PluginBuilderPage } from "@/components/PluginBuilderPage"
import { HistoryAndAuditPage, PublishDialog } from "@/components/PublishAndHistoryDialogs"
import { SiteEditor } from "@/components/SiteEditor"

type NavSection = "sites" | "global" | "plugins" | "history"

export default function App() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [username, setUsername] = useState("admin")
  const [loginUser, setLoginUser] = useState("admin")
  const [loginPass, setLoginPass] = useState("")
  const [loginLoading, setLoginLoading] = useState(false)
  const [loginError, setLoginError] = useState("")

  const [nav, setNav] = useState<NavSection>("sites")
  const [draft, setDraft] = useState<DraftOverview | null>(null)
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [siteFilter, setSiteFilter] = useState("")
  const [selectedSitePath, setSelectedSitePath] = useState<string>("")
  const [currentFile, setCurrentFile] = useState<FileDetailResponse | null>(null)
  const [saving, setSaving] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)

  // New / Duplicate Site Modal
  const [newSiteOpen, setNewSiteOpen] = useState(false)
  const [copySourcePath, setCopySourcePath] = useState<string>("")
  const [newSiteName, setNewSiteName] = useState("")
  const [newSiteAddrs, setNewSiteAddrs] = useState("")
  const [newSiteMode, setNewSiteMode] = useState("proxy")
  const [newSiteTarget, setNewSiteTarget] = useState("127.0.0.1:8080")
  const [hostDirectory, setHostDirectory] = useState<(HostDirectory & { managed: boolean }) | null>(null)
  const isFileSite = newSiteMode === "static" || newSiteMode === "spa"

  // Toast message
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null)

  const notify = useCallback((text: string, isError = false) => {
    setToast({ text, isError })
    setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur))
    }, 4500)
  }, [])

  const loadWorkspace = useCallback(async () => {
    try {
      const [ov, rt] = await Promise.all([api.getDraft(), api.runtimeStatus()])
      setDraft(ov)
      setRuntime(rt)
      if (!selectedSitePath && ov.sites.length > 0) {
        setSelectedSitePath(ov.sites[0].path)
      }
      return ov
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load workspace", true)
      return null
    }
  }, [selectedSitePath, notify])

  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.authenticated && res.csrfToken) {
          setCSRFToken(res.csrfToken)
          setAuthenticated(true)
          setUsername(res.username || "admin")
        }
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true))
  }, [])

  useEffect(() => {
    if (authenticated) {
      loadWorkspace()
    }
  }, [authenticated])

  // Load selected file when nav or selectedSitePath changes
  useEffect(() => {
    if (!authenticated) return
    if (nav === "global") {
      api
        .getDraftFile("Caddyfile")
        .then(setCurrentFile)
        .catch((err) => notify(err.message, true))
    } else if (nav === "sites" && selectedSitePath) {
      api
        .getDraftFile(selectedSitePath)
        .then(setCurrentFile)
        .catch((err) => notify(err.message, true))
    }
  }, [authenticated, nav, selectedSitePath])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginLoading(true)
    setLoginError("")
    try {
      const res = await api.login(loginUser, loginPass)
      setCSRFToken(res.csrfToken)
      setUsername(res.username)
      setAuthenticated(true)
      setLoginPass("")
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed")
    } finally {
      setLoginLoading(false)
    }
  }

  const handleLogout = async () => {
    await api.logout().catch(() => {})
    setCSRFToken("")
    setAuthenticated(false)
  }

  const saveSiteView = async (siteView: SiteFileView) => {
    if (!draft || !currentFile) return
    setSaving(true)
    try {
      const ov = await api.saveDraft({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        upserts: [{ path: currentFile.path, siteView }],
      })
      setDraft(ov)
      const refreshed = await api.getDraftFile(currentFile.path)
      setCurrentFile(refreshed)
      notify(`Saved ${currentFile.path} to draft v${ov.draftVersion}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : "Save failed", true)
      await loadWorkspace()
    } finally {
      setSaving(false)
    }
  }

  const saveGlobalView = async (globalView: GlobalFileView) => {
    if (!draft) return
    setSaving(true)
    try {
      const ov = await api.saveDraft({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        upserts: [{ path: "Caddyfile", globalView }],
      })
      setDraft(ov)
      const refreshed = await api.getDraftFile("Caddyfile")
      setCurrentFile(refreshed)
      notify(`Saved main Caddyfile to draft v${ov.draftVersion}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : "Save failed", true)
      await loadWorkspace()
    } finally {
      setSaving(false)
    }
  }

  const saveRawFile = async (path: string, raw: string) => {
    if (!draft) return
    setSaving(true)
    try {
      const ov = await api.saveDraft({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        upserts: [{ path, raw }],
      })
      setDraft(ov)
      const refreshed = await api.getDraftFile(path)
      setCurrentFile(refreshed)
      notify(`Saved raw ${path} to draft v${ov.draftVersion}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : "Save failed", true)
      await loadWorkspace()
    } finally {
      setSaving(false)
    }
  }

  const deleteSiteFile = async (path: string) => {
    if (!draft) return
    setSaving(true)
    try {
      const ov = await api.saveDraft({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        deletePaths: [path],
      })
      setDraft(ov)
      const nextSite = ov.sites[0]?.path || ""
      setSelectedSitePath(nextSite)
      if (!nextSite) setCurrentFile(null)
      notify(`Removed ${path} from draft`)
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to delete site", true)
    } finally {
      setSaving(false)
    }
  }

  const handleCreateOrCopySite = async () => {
    if (!draft || !newSiteName.trim() || saving) return
    setSaving(true)
    try {
      const addrs = newSiteAddrs
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const created = await api.createSite({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        fileName: newSiteName.trim(),
        copyFromPath: copySourcePath || undefined,
        addresses: addrs.length > 0 ? addrs : undefined,
        mode: newSiteMode,
        upstream: newSiteMode === "proxy" ? newSiteTarget : undefined,
        rootPath: isFileSite && !hostDirectory ? newSiteTarget.trim() || undefined : undefined,
        hostDirectory: isFileSite && !copySourcePath && hostDirectory
          ? { root: hostDirectory.root, path: hostDirectory.path }
          : undefined,
        redirectTo: newSiteMode === "redirect" ? newSiteTarget : undefined,
      })
      setNewSiteOpen(false)
      setNewSiteName("")
      setNewSiteAddrs("")
      setCopySourcePath("")
      setHostDirectory(null)
      await loadWorkspace()
      setNav("sites")
      setSelectedSitePath(created.path)
      setCurrentFile(created)
      notify(`Site ${created.path} created`)
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create site", true)
    } finally {
      setSaving(false)
    }
  }

  const handleResetDraft = async () => {
    try {
      const ov = await api.resetDraft()
      setDraft(ov)
      if (nav === "global") {
        setCurrentFile(await api.getDraftFile("Caddyfile"))
      } else if (selectedSitePath) {
        const target = ov.sites.find((s) => s.path === selectedSitePath)?.path || ov.sites[0]?.path
        if (target) {
          setSelectedSitePath(target)
          setCurrentFile(await api.getDraftFile(target))
        }
      }
      notify("Draft reset to active revision")
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to reset draft", true)
    }
  }

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-950 text-xs text-zinc-500">
        Initializing control plane...
      </div>
    )
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4">
        <div className="w-full max-w-sm space-y-6 rounded-lg border border-zinc-800/90 bg-zinc-950 p-6 shadow-2xl">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-400">
              <Shield className="h-5 w-5" />
              <span className="font-mono text-xs uppercase tracking-widest">
                127.0.0.1:18090
              </span>
            </div>
            <h1 className="text-lg font-semibold text-zinc-100">Caddy Control Panel</h1>
            <p className="text-xs text-zinc-400">
              Single-admin authentication (initial password hash injected via Docker Compose Secret)
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs text-zinc-300">Admin Username</label>
              <Input
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                autoComplete="username"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-300">Admin Password</label>
              <Input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                placeholder="Enter admin password"
                autoComplete="current-password"
              />
            </div>
            {loginError && (
              <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {loginError}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loginLoading}>
              {loginLoading ? "Verifying..." : "Sign In"}
            </Button>
          </form>
        </div>
      </div>
    )
  }

  const filteredSites = (draft?.sites || []).filter((s) => {
    const q = siteFilter.trim().toLowerCase()
    if (!q) return true
    return (
      s.name.toLowerCase().includes(q) ||
      s.addresses.some((a) => a.toLowerCase().includes(q))
    )
  })

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Top Operational Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800/90 bg-zinc-950 px-4">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-emerald-400" />
            <span className="text-sm font-semibold tracking-tight">Caddy Control Plane</span>
          </div>

          <nav className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setNav("sites")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                nav === "sites"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Sites ({draft?.sites.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setNav("global")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                nav === "global"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              Global & Snippets
              {draft?.mainModified && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setNav("plugins")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                nav === "plugins"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Boxes className="h-3.5 w-3.5" />
              Plugins & Builder
            </button>
            <button
              type="button"
              onClick={() => setNav("history")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                nav === "history"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              History & Audit
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-2 text-xs text-zinc-400 xl:flex">
            <Badge variant={runtime?.supervisor?.running ? "emerald" : "zinc"}>
              {runtime?.supervisor?.caddyVersion || runtime?.activeBinary?.caddyVersion || "Caddy"}
            </Badge>
            <span className="font-mono text-[11px]">
              Active #{draft?.activeRevision ?? 1} · Draft v{draft?.draftVersion ?? 1}
            </span>
          </div>

          {draft?.hasUnpublishedChanges && (
            <Button variant="ghost" size="sm" onClick={handleResetDraft} title="Discard unpublished changes">
              <RotateCcw className="h-3.5 w-3.5" /> Reset Draft
            </Button>
          )}

          <Button size="sm" onClick={() => setPublishOpen(true)}>
            <UploadCloud className="h-3.5 w-3.5" />
            Validate & Publish
            {draft?.hasUnpublishedChanges && (
              <span className="ml-0.5 rounded bg-zinc-950/30 px-1 text-[10px]">Pending</span>
            )}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            title={`Sign out (${username})`}
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Stale Draft Conflict Banner */}
      {draft?.isStale && (
        <div className="flex items-center justify-between border-b border-red-500/30 bg-red-500/15 px-4 py-2 text-xs text-red-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-400" />
            <span>
              Conflict detected: Current draft is based on revision #{draft.baseRevision}, while the active revision has advanced to #{draft.activeRevision}. Publishing a stale draft is blocked to prevent overwriting live changes.
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={handleResetDraft}>
            Sync Draft to Revision #{draft.activeRevision}
          </Button>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 rounded-md border px-4 py-2.5 text-xs shadow-xl ${
            toast.isError
              ? "border-red-500/40 bg-zinc-950 text-red-300"
              : "border-emerald-500/40 bg-zinc-950 text-emerald-300"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1">
        {nav === "sites" && (
          <>
            {/* Left Sidebar: 22 Sites List */}
            <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800/90 bg-zinc-950">
              <div className="space-y-2 border-b border-zinc-800/80 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-300">
                    Site Files ({filteredSites.length})
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCopySourcePath("")
                      setNewSiteName("")
                      setNewSiteAddrs("")
                      setHostDirectory(null)
                      setNewSiteOpen(true)
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> New Site
                  </Button>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
                  <Input
                    className="h-7 pl-7 text-xs"
                    placeholder="Filter by domain or filename..."
                    value={siteFilter}
                    onChange={(e) => setSiteFilter(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex-1 divide-y divide-zinc-900 overflow-y-auto">
                {filteredSites.map((s) => {
                  const active = selectedSitePath === s.path
                  return (
                    <button
                      key={s.path}
                      type="button"
                      onClick={() => setSelectedSitePath(s.path)}
                      className={`w-full px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        active ? "bg-zinc-900" : "hover:bg-zinc-900/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`truncate font-mono text-xs font-medium ${
                            s.disabled
                              ? "text-zinc-500 line-through"
                              : active
                                ? "text-emerald-400"
                                : "text-zinc-200"
                          }`}
                        >
                          {s.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {s.blockCount > 1 && (
                            <Badge variant="zinc">{s.blockCount} blocks</Badge>
                          )}
                          {s.disabled && <Badge variant="amber">Disabled</Badge>}
                          {s.modified && (
                            <span
                              className="h-2 w-2 rounded-full bg-amber-400"
                              title="Draft modified"
                            />
                          )}
                        </div>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                        {s.addresses.slice(0, 2).join(", ")}
                        {s.addresses.length > 2 ? ` +${s.addresses.length - 2}` : ""}
                      </div>
                    </button>
                  )
                })}
              </div>
            </aside>

            {/* Right Main Site Editor */}
            <main className="min-w-0 flex-1 bg-zinc-950/30">
              {currentFile && currentFile.kind === "site" ? (
                <SiteEditor
                  file={currentFile}
                  saving={saving}
                  onSaveSiteView={saveSiteView}
                  onSaveRaw={(raw) => saveRawFile(currentFile.path, raw)}
                  onDeleteSite={() => deleteSiteFile(currentFile.path)}
                  onDuplicateSite={() => {
                    setCopySourcePath(currentFile.path)
                    setNewSiteName(
                      currentFile.path.replace(/^sites\//, "").replace(/\.caddy$/, "-copy")
                    )
                    setNewSiteAddrs("")
                    setNewSiteOpen(true)
                  }}
                  onNotify={notify}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                  Select a site file from the sidebar to edit
                </div>
              )}
            </main>
          </>
        )}

        {nav === "global" && (
          <main className="min-w-0 flex-1">
            {currentFile && currentFile.kind === "main" ? (
              <GlobalEditor
                file={currentFile}
                saving={saving}
                onSaveGlobalView={saveGlobalView}
                onSaveRaw={(raw) => saveRawFile("Caddyfile", raw)}
                onNotify={notify}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                Loading main Caddyfile...
              </div>
            )}
          </main>
        )}

        {nav === "plugins" && (
          <main className="min-w-0 flex-1">
            <PluginBuilderPage
              onNotify={notify}
              onRuntimeChanged={() => loadWorkspace()}
            />
          </main>
        )}

        {nav === "history" && (
          <main className="min-w-0 flex-1">
            <HistoryAndAuditPage
              onRolledBack={() => loadWorkspace()}
              onNotify={notify}
            />
          </main>
        )}
      </div>

      {/* Create / Duplicate Site Dialog */}
      <Dialog open={newSiteOpen} onOpenChange={setNewSiteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{copySourcePath ? `Duplicate Site (${copySourcePath})` : "Create Site"}</DialogTitle>
            <DialogDescription>
              New site files are saved under sites/*.caddy in the draft and automatically included via import sites/*.caddy in the main Caddyfile.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div>
              <label className="mb-1 block text-zinc-300">Site Filename</label>
              <Input
                className="font-mono"
                placeholder="e.g. app.noy.asia (.caddy appended automatically)"
                value={newSiteName}
                onChange={(e) => setNewSiteName(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-zinc-300">
                Site Addresses (comma- or space-separated, optional)
              </label>
              <Input
                className="font-mono"
                placeholder="app.noy.asia, http://app.noy.asia"
                value={newSiteAddrs}
                onChange={(e) => setNewSiteAddrs(e.target.value)}
              />
            </div>
            {!copySourcePath && (
              <>
                <div>
                  <label className="mb-1 block text-zinc-300">Initial Template</label>
                  <select
                    value={newSiteMode}
                    onChange={(e) => {
                      const m = e.target.value
                      setNewSiteMode(m)
                      setHostDirectory(null)
                      if (m === "proxy") setNewSiteTarget("127.0.0.1:8080")
                      else if (m === "redirect") setNewSiteTarget("https://noy.asia")
                      else setNewSiteTarget("")
                    }}
                    className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                  >
                    <option value="proxy">Reverse Proxy (bt_proxy)</option>
                    <option value="static">Static File Directory (root + fs)</option>
                    <option value="spa">Single-Page Application (SPA try_files fallback)</option>
                    <option value="redirect">HTTP Redirect (redir)</option>
                  </select>
                </div>
                {!hostDirectory && (
                  <div>
                    <label className="mb-1 block text-zinc-300">
                      {newSiteMode === "proxy"
                        ? "Upstream Address"
                        : newSiteMode === "redirect"
                          ? "Redirect Target URL"
                          : "Site Root Path in Caddy Container"}
                    </label>
                    <Input
                      className="font-mono"
                      placeholder={isFileSite ? "Leave blank to use /srv/sites/<site-name>" : undefined}
                      value={newSiteTarget}
                      onChange={(e) => setNewSiteTarget(e.target.value)}
                    />
                  </div>
                )}
                {isFileSite && (
                  <HostDirectoryPicker selected={hostDirectory} onSelect={setHostDirectory} />
                )}
              </>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" disabled={saving} onClick={() => setNewSiteOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving || !newSiteName.trim()} onClick={handleCreateOrCopySite}>
              {saving ? "Creating..." : "Create Site"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Publish & Validate Dialog */}
      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        draft={draft}
        onPublished={async () => {
          const ov = await loadWorkspace()
          if (nav === "global") {
            setCurrentFile(await api.getDraftFile("Caddyfile"))
          } else if (selectedSitePath && ov) {
            setCurrentFile(await api.getDraftFile(selectedSitePath))
          }
        }}
        onJumpToFile={(path) => {
          if (path === "Caddyfile") {
            setNav("global")
          } else {
            setNav("sites")
            setSelectedSitePath(path)
          }
        }}
        onNotify={notify}
      />
    </div>
  )
}
