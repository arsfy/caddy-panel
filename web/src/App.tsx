import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  ArrowLeft,
  Boxes,
  ChevronRight,
  Command as CommandIcon,
  Globe,
  LayoutDashboard,
  LogOut,
  PanelLeft,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  UploadCloud,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { type Command, CommandPalette } from "@/components/CommandPalette"
import { ConfigTransferDialog, type TransferTab } from "@/components/ConfigTransferDialog"
import { GlobalEditor } from "@/components/GlobalEditor"
import { LoginScreen } from "@/components/LoginScreen"
import { NewSiteDialog } from "@/components/NewSiteDialog"
import { OverviewPage } from "@/components/OverviewPage"
import { PluginBuilderPage } from "@/components/PluginBuilderPage"
import { HistoryAndAuditPage, PublishDialog } from "@/components/PublishAndHistoryDialogs"
import { BootSplash, type NavSection, Sidebar, StatusBar } from "@/components/Shell"
import { SiteEditor } from "@/components/SiteEditor"
import { SiteList } from "@/components/SiteList"
import { Button } from "@/components/ui/button"
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  Kbd,
  ProgressBar,
  Skeleton,
  StatusDot,
  TooltipProvider,
} from "@/components/ui/primitives"
import { ToastProvider, useToast } from "@/components/ui/toast"
import { ApiClientError, api, setCSRFToken } from "@/lib/api"
import { useDelayed, useHotkey, useInflight } from "@/lib/hooks"
import type { DraftOverview, FileDetailResponse, GlobalFileView, RuntimeStatus, SiteFileView } from "@/lib/types"
import { cn, modKey } from "@/lib/utils"

const NAV_LABELS: Record<NavSection, string> = {
  overview: "Overview",
  sites: "Sites",
  global: "Global & Snippets",
  plugins: "Plugins & Builder",
  history: "History & Audit",
}

const LS = {
  nav: "cp.nav",
  collapsed: "cp.sidebarCollapsed",
  site: "cp.selectedSite",
}

function readLS(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function writeLS(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

export default function App() {
  return (
    <TooltipProvider delayDuration={300}>
      <ToastProvider>
        <Root />
      </ToastProvider>
    </TooltipProvider>
  )
}

function Root() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [username, setUsername] = useState("admin")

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

  if (!authChecked) return <BootSplash />

  if (!authenticated) {
    return (
      <LoginScreen
        onAuthenticated={(u) => {
          setUsername(u)
          setAuthenticated(true)
        }}
      />
    )
  }

  return (
    <Workspace
      username={username}
      onSignedOut={() => {
        setCSRFToken("")
        setAuthenticated(false)
      }}
    />
  )
}

function EditorSkeleton() {
  return (
    <div className="flex h-full flex-col animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
          <div className="min-w-0 space-y-1.5">
            <Skeleton className="h-3 w-48 max-w-full" />
            <Skeleton className="h-2 w-64 max-w-full" />
          </div>
        </div>
        <div className="flex min-w-0 gap-1.5">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-7 w-16" />
        </div>
      </div>
      <div className="flex gap-3 border-b border-zinc-800 px-4 py-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="mx-auto w-full max-w-[1200px] space-y-3 p-4">
        {[64, 200, 260].map((h, i) => (
          <div key={i} className="overflow-hidden rounded-lg border border-zinc-800" style={{ opacity: 1 - i * 0.25 }}>
            <div className="border-b border-zinc-800 bg-zinc-900/40 px-3 py-2">
              <Skeleton className="h-3 w-36" />
            </div>
            <div className="space-y-2 p-3" style={{ height: h }}>
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Workspace({ username, onSignedOut }: { username: string; onSignedOut: () => void }) {
  const { notify } = useToast()

  const [nav, setNavState] = useState<NavSection>(() => {
    const v = readLS(LS.nav, "overview") as NavSection
    return v in NAV_LABELS ? v : "overview"
  })
  const [collapsed, setCollapsed] = useState(() => readLS(LS.collapsed, "0") === "1")
  const [draft, setDraft] = useState<DraftOverview | null>(null)
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [online, setOnline] = useState(true)
  const [workspaceLoading, setWorkspaceLoading] = useState(true)
  const [selectedSitePath, setSelectedSitePath] = useState<string>(() => readLS(LS.site, ""))
  const [siteEditorOpen, setSiteEditorOpen] = useState(false)
  const [currentFile, setCurrentFile] = useState<FileDetailResponse | null>(null)
  const [fileError, setFileError] = useState("")
  const [saving, setSaving] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [transfer, setTransfer] = useState<{ open: boolean; tab: TransferTab }>({ open: false, tab: "export" })
  const [newSite, setNewSite] = useState<{ open: boolean; copySourcePath: string; initialName: string }>({
    open: false,
    copySourcePath: "",
    initialName: "",
  })

  // Unsaved-changes guard
  const [editorDirty, setEditorDirty] = useState(false)
  const [pendingAction, setPendingAction] = useState<null | (() => void)>(null)

  const inflight = useInflight()
  const showTopProgress = useDelayed(inflight > 0, 120)

  const selectedRef = useRef(selectedSitePath)
  selectedRef.current = selectedSitePath

  useEffect(() => writeLS(LS.nav, nav), [nav])
  useEffect(() => writeLS(LS.collapsed, collapsed ? "1" : "0"), [collapsed])
  useEffect(() => writeLS(LS.site, selectedSitePath), [selectedSitePath])

  const handleAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.status === 401) {
        notify("Session expired — please sign in again", true)
        onSignedOut()
        return true
      }
      return false
    },
    [notify, onSignedOut]
  )

  const guard = useCallback(
    (action: () => void) => {
      if (editorDirty) setPendingAction(() => action)
      else action()
    },
    [editorDirty]
  )

  const setNav = useCallback((n: NavSection) => guard(() => setNavState(n)), [guard])

  const openSite = useCallback(
    (path: string) =>
      guard(() => {
        setNavState("sites")
        setSelectedSitePath(path)
        setSiteEditorOpen(true)
      }),
    [guard]
  )

  const loadWorkspace = useCallback(async () => {
    try {
      const [ov, rt] = await Promise.all([api.getDraft(), api.runtimeStatus()])
      setDraft(ov)
      setRuntime(rt)
      setOnline(true)
      const sites = ov.sites || []
      if (sites.length > 0 && !sites.some((s) => s.path === selectedRef.current)) {
        setSelectedSitePath(sites[0].path)
      }
      return ov
    } catch (err) {
      if (!handleAuthError(err)) {
        if (err instanceof TypeError) setOnline(false)
        notify(err instanceof Error ? err.message : "Failed to load workspace", true)
      }
      return null
    } finally {
      setWorkspaceLoading(false)
    }
  }, [notify, handleAuthError])

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])

  // Background runtime heartbeat for the status bar.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return
      api
        .runtimeStatus(true)
        .then((rt) => {
          setRuntime(rt)
          setOnline(true)
        })
        .catch((err) => {
          if (!handleAuthError(err)) setOnline(false)
        })
    }, 15000)
    return () => clearInterval(t)
  }, [handleAuthError])

  // Load the file for the active editor; ignore out-of-order responses.
  const reqId = useRef(0)
  const targetPath = nav === "global" ? "Caddyfile" : nav === "sites" ? selectedSitePath : ""
  useEffect(() => {
    if (!targetPath) return
    const id = ++reqId.current
    setFileError("")
    api
      .getDraftFile(targetPath)
      .then((f) => {
        if (id === reqId.current) setCurrentFile(f)
      })
      .catch((err) => {
        if (id !== reqId.current || handleAuthError(err)) return
        setFileError(err.message)
        notify(err.message, true)
      })
  }, [targetPath, notify, handleAuthError])

  // Warn before closing the tab with unsaved edits.
  useEffect(() => {
    if (!editorDirty) return
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", h)
    return () => window.removeEventListener("beforeunload", h)
  }, [editorDirty])

  const handleLogout = useCallback(
    () =>
      guard(async () => {
        await api.logout().catch(() => {})
        onSignedOut()
      }),
    [guard, onSignedOut]
  )

  /* ---------------------------- draft mutations ---------------------------- */

  const saveUpsert = async (
    path: string,
    upsert: { raw?: string; siteView?: SiteFileView; globalView?: GlobalFileView },
    label: string
  ) => {
    if (!draft) return
    setSaving(true)
    try {
      const ov = await api.saveDraft({
        baseRevision: draft.baseRevision,
        draftVersion: draft.draftVersion,
        upserts: [{ path, ...upsert }],
      })
      setDraft(ov)
      setCurrentFile(await api.getDraftFile(path))
      notify(`Saved ${label} to draft v${ov.draftVersion}`)
    } catch (err) {
      if (!handleAuthError(err)) {
        notify(err instanceof Error ? err.message : "Save failed", true)
        await loadWorkspace()
      }
    } finally {
      setSaving(false)
    }
  }

  const saveSiteView = async (siteView: SiteFileView) => {
    if (!currentFile) return
    await saveUpsert(currentFile.path, { siteView }, currentFile.path)
  }
  const saveGlobalView = (globalView: GlobalFileView) => saveUpsert("Caddyfile", { globalView }, "main Caddyfile")
  const saveRawFile = (path: string, raw: string) => saveUpsert(path, { raw }, `raw ${path}`)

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
      const nextSite = ov.sites?.[0]?.path || ""
      setEditorDirty(false)
      setSelectedSitePath(nextSite)
      if (!nextSite) setCurrentFile(null)
      notify(`Removed ${path} from draft`)
    } catch (err) {
      if (!handleAuthError(err)) notify(err instanceof Error ? err.message : "Failed to delete site", true)
    } finally {
      setSaving(false)
    }
  }

  const handleResetDraft = async () => {
    setResetting(true)
    try {
      const ov = await api.resetDraft()
      setDraft(ov)
      setEditorDirty(false)
      if (nav === "global") {
        setCurrentFile(await api.getDraftFile("Caddyfile"))
      } else if (selectedSitePath) {
        const target = ov.sites?.find((s) => s.path === selectedSitePath)?.path || ov.sites?.[0]?.path
        if (target) {
          setSelectedSitePath(target)
          setCurrentFile(await api.getDraftFile(target))
        }
      }
      notify("Draft reset to active revision")
      setResetConfirmOpen(false)
    } catch (err) {
      if (!handleAuthError(err)) notify(err instanceof Error ? err.message : "Failed to reset draft", true)
    } finally {
      setResetting(false)
    }
  }

  // Imports change the draft version, so resolve unsaved editor edits first.
  const openTransfer = useCallback(
    (tab: TransferTab = "export") => guard(() => setTransfer({ open: true, tab })),
    [guard]
  )

  const openNewSite = useCallback(
    () => guard(() => setNewSite({ open: true, copySourcePath: "", initialName: "" })),
    [guard]
  )

  /* -------------------------------- hotkeys -------------------------------- */

  useHotkey("mod+k", () => setPaletteOpen((o) => !o))
  useHotkey("[", () => setCollapsed((c) => !c))

  /* ---------------------------- command palette ---------------------------- */

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      {
        id: "nav-overview",
        group: "Navigate",
        label: "Overview",
        icon: LayoutDashboard,
        run: () => setNav("overview"),
      },
      { id: "nav-sites", group: "Navigate", label: "Sites", icon: Globe, run: () => setNav("sites") },
      {
        id: "nav-global",
        group: "Navigate",
        label: "Global & Snippets",
        hint: "Caddyfile",
        icon: Settings2,
        run: () => setNav("global"),
      },
      { id: "nav-plugins", group: "Navigate", label: "Plugins & Builder", icon: Boxes, run: () => setNav("plugins") },
      { id: "nav-history", group: "Navigate", label: "History & Audit", icon: Activity, run: () => setNav("history") },
      {
        id: "act-publish",
        group: "Actions",
        label: "Validate & publish draft",
        icon: UploadCloud,
        keywords: "deploy release",
        run: () => setPublishOpen(true),
      },
      { id: "act-new", group: "Actions", label: "Create new site", icon: Plus, keywords: "add", run: openNewSite },
      {
        id: "act-export",
        group: "Actions",
        label: "Export configuration",
        hint: ".zip / .tar.gz",
        icon: ArrowDownUp,
        keywords: "backup download archive sites caddyfile",
        run: () => openTransfer("export"),
      },
      {
        id: "act-import",
        group: "Actions",
        label: "Import configuration",
        hint: "into draft",
        icon: ArrowDownUp,
        keywords: "restore upload archive sites caddyfile migrate",
        run: () => openTransfer("import"),
      },
      {
        id: "act-sidebar",
        group: "Actions",
        label: collapsed ? "Expand sidebar" : "Collapse sidebar",
        icon: PanelLeft,
        run: () => setCollapsed((c) => !c),
      },
    ]
    if (draft?.hasUnpublishedChanges) {
      list.push({
        id: "act-reset",
        group: "Actions",
        label: "Reset draft to active revision",
        icon: RotateCcw,
        keywords: "discard",
        run: () => setResetConfirmOpen(true),
      })
    }
    list.push({ id: "act-logout", group: "Actions", label: "Sign out", icon: LogOut, run: handleLogout })
    for (const s of draft?.sites || []) {
      list.push({
        id: `site-${s.path}`,
        group: "Sites",
        label: s.name,
        hint: (s.addresses || []).slice(0, 2).join(", "),
        keywords: `${s.path} ${(s.addresses || []).join(" ")}`,
        icon: Globe,
        run: () => openSite(s.path),
      })
    }
    return list
  }, [draft, collapsed, setNav, openSite, openNewSite, openTransfer, handleLogout])

  /* --------------------------------- render -------------------------------- */

  const pendingCount =
    (draft?.sites || []).filter((s) => s.modified || s.isNew).length +
    (draft?.deletedPaths?.length || 0) +
    (draft?.mainModified ? 1 : 0)

  const fileReady = !!currentFile && currentFile.path === targetPath
  const showSiteEditor = siteEditorOpen && Boolean(selectedSitePath)
  const sv = runtime?.supervisor

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Global request progress */}
      <ProgressBar active={showTopProgress} className="fixed inset-x-0 top-0 z-[80]" />

      <div className="flex min-h-0 flex-1">
        <Sidebar
          nav={nav}
          onNav={setNav}
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((c) => !c)}
          draft={draft}
          username={username}
          onLogout={handleLogout}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top bar */}
          <header className="flex h-11 shrink-0 items-center gap-3 border-b border-zinc-800 bg-zinc-950 px-3">
            <nav className="flex min-w-0 items-center gap-1.5 text-[12px]" aria-label="Breadcrumb">
              <span className="hidden text-zinc-500 sm:inline">Control plane</span>
              <ChevronRight className="hidden h-3 w-3 shrink-0 text-zinc-700 sm:block" />
              <span
                className={cn(
                  "truncate",
                  nav === "sites" && selectedSitePath ? "text-zinc-400" : "font-medium text-zinc-100"
                )}
              >
                {NAV_LABELS[nav]}
              </span>
              {nav === "sites" && selectedSitePath && (
                <>
                  <ChevronRight className="h-3 w-3 shrink-0 text-zinc-700" />
                  <span className="truncate font-mono font-medium text-zinc-100">{selectedSitePath}</span>
                </>
              )}
              {editorDirty && <Badge variant="amber">unsaved</Badge>}
            </nav>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ml-auto hidden h-7 w-56 items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/50 px-2 text-[11.5px] text-zinc-500 transition-colors hover:border-zinc-700 hover:text-zinc-300 md:flex cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              Search sites & actions…
              <span className="ml-auto flex items-center gap-0.5">
                <Kbd>{modKey === "⌘" ? <CommandIcon className="h-2.5 w-2.5" /> : "Ctrl"}</Kbd>
                <Kbd>K</Kbd>
              </span>
            </button>

            <div className="ml-auto flex shrink-0 items-center gap-1.5 md:ml-0">
              <div className="hidden items-center gap-1.5 rounded-md border border-zinc-800 px-2 py-1 text-[11px] lg:flex">
                <StatusDot tone={sv?.running ? "emerald" : runtime ? "red" : "zinc"} pulse={sv?.running} />
                <span className="font-mono text-zinc-300">
                  {sv?.caddyVersion || runtime?.activeBinary?.caddyVersion || "Caddy"}
                </span>
                <span className="text-zinc-700">|</span>
                <span className="font-mono text-zinc-500">#{draft?.activeRevision ?? "—"}</span>
              </div>

              {draft?.hasUnpublishedChanges && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setResetConfirmOpen(true)}
                  title="Discard unpublished changes"
                >
                  <RotateCcw /> Reset
                </Button>
              )}

              <Button size="sm" onClick={() => setPublishOpen(true)} disabled={!draft}>
                <UploadCloud />
                Publish
                {pendingCount > 0 && (
                  <span className="ml-0.5 min-w-4 rounded bg-zinc-950/25 px-1 text-[10px] font-bold tabular">
                    {pendingCount}
                  </span>
                )}
              </Button>
            </div>
          </header>

          {/* Stale draft conflict */}
          {draft?.isStale && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-red-500/25 bg-red-500/[0.08] px-4 py-1.5 text-[11.5px] text-red-200 animate-fade-in">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                <span>
                  <b>Conflict:</b> draft is based on revision #{draft.baseRevision} but #{draft.activeRevision} is
                  active. Publishing is blocked to prevent overwriting live changes.
                </span>
              </div>
              <Button variant="secondary" size="xs" loading={resetting} onClick={handleResetDraft}>
                Sync draft to #{draft.activeRevision}
              </Button>
            </div>
          )}

          {/* Main */}
          <div className="flex min-h-0 flex-1">
            {nav === "overview" && (
              <main className="min-w-0 flex-1">
                <OverviewPage
                  draft={draft}
                  runtime={runtime}
                  onOpenSite={openSite}
                  onOpenGlobal={() => setNav("global")}
                  onNavigate={setNav}
                  onPublish={() => setPublishOpen(true)}
                />
              </main>
            )}

            {nav === "sites" && (
              <>
                <SiteList
                  className={showSiteEditor ? "hidden lg:flex" : undefined}
                  sites={draft?.sites || []}
                  deletedPaths={draft?.deletedPaths || []}
                  loading={workspaceLoading}
                  selectedPath={selectedSitePath}
                  onSelect={(path) => {
                    if (path === selectedSitePath) setSiteEditorOpen(true)
                    else openSite(path)
                  }}
                  onNew={openNewSite}
                  onTransfer={() => openTransfer("export")}
                />
                <div className={cn("min-w-0 flex-1 flex-col", showSiteEditor ? "flex" : "hidden lg:flex")}>
                  <div className="shrink-0 border-b border-zinc-800 px-3 py-1.5 lg:hidden">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setSiteEditorOpen(false)}>
                      <ArrowLeft /> Site files
                    </Button>
                  </div>
                  <main className="min-h-0 flex-1">
                    {!selectedSitePath && !workspaceLoading ? (
                      <EmptyState
                        icon={Globe}
                        title="No site selected"
                        description="Select a site file from the list, or create a new one."
                        action={
                          <Button size="sm" onClick={openNewSite}>
                            <Plus /> New site
                          </Button>
                        }
                        className="h-full"
                      />
                    ) : fileError && !fileReady ? (
                      <EmptyState
                        icon={AlertTriangle}
                        title="Failed to load file"
                        description={fileError}
                        className="h-full"
                      />
                    ) : fileReady && currentFile.kind === "site" ? (
                      <SiteEditor
                        key={currentFile.path}
                        file={currentFile}
                        saving={saving}
                        onSaveSiteView={saveSiteView}
                        onSaveRaw={(raw) => saveRawFile(currentFile.path, raw)}
                        onDeleteSite={() => deleteSiteFile(currentFile.path)}
                        onDuplicateSite={() =>
                          guard(() =>
                            setNewSite({
                              open: true,
                              copySourcePath: currentFile.path,
                              initialName: currentFile.path.replace(/^sites\//, "").replace(/\.caddy$/, "-copy"),
                            })
                          )
                        }
                        onNotify={notify}
                        onDirtyChange={setEditorDirty}
                      />
                    ) : (
                      <EditorSkeleton />
                    )}
                  </main>
                </div>
              </>
            )}

            {nav === "global" && (
              <main className="min-w-0 flex-1">
                {fileError && !fileReady ? (
                  <EmptyState
                    icon={AlertTriangle}
                    title="Failed to load Caddyfile"
                    description={fileError}
                    className="h-full"
                  />
                ) : fileReady && currentFile.kind === "main" ? (
                  <GlobalEditor
                    file={currentFile}
                    saving={saving}
                    onSaveGlobalView={saveGlobalView}
                    onSaveRaw={(raw) => saveRawFile("Caddyfile", raw)}
                    onNotify={notify}
                    onDirtyChange={setEditorDirty}
                  />
                ) : (
                  <EditorSkeleton />
                )}
              </main>
            )}

            {nav === "plugins" && (
              <main className="min-w-0 flex-1">
                <PluginBuilderPage onNotify={notify} onRuntimeChanged={() => loadWorkspace()} />
              </main>
            )}

            {nav === "history" && (
              <main className="min-w-0 flex-1">
                <HistoryAndAuditPage onRolledBack={() => loadWorkspace()} onNotify={notify} />
              </main>
            )}
          </div>
        </div>
      </div>

      <StatusBar runtime={runtime} draft={draft} online={online} />

      {/* Dialogs */}
      <ConfigTransferDialog
        open={transfer.open}
        defaultTab={transfer.tab}
        onOpenChange={(open) => setTransfer((t) => ({ ...t, open }))}
        draft={draft}
        onNotify={notify}
        onImported={async (ov) => {
          setDraft(ov)
          setEditorDirty(false)
          await loadWorkspace()
          // Reload the open editor; its file may have been replaced or deleted.
          if (targetPath && (targetPath === "Caddyfile" || ov.sites?.some((s) => s.path === targetPath))) {
            setCurrentFile(await api.getDraftFile(targetPath))
          }
        }}
      />

      <NewSiteDialog
        open={newSite.open}
        onOpenChange={(open) => setNewSite((s) => ({ ...s, open }))}
        copySourcePath={newSite.copySourcePath}
        initialName={newSite.initialName}
        draft={draft}
        onNotify={notify}
        onCreated={async (created) => {
          await loadWorkspace()
          setEditorDirty(false)
          setNavState("sites")
          setSelectedSitePath(created.path)
          setSiteEditorOpen(true)
          setCurrentFile(created)
        }}
      />

      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        draft={draft}
        onPublished={async () => {
          const ov = await loadWorkspace()
          if (nav === "global") {
            setCurrentFile(await api.getDraftFile("Caddyfile"))
          } else if (nav === "sites" && selectedSitePath && ov) {
            setCurrentFile(await api.getDraftFile(selectedSitePath))
          }
        }}
        onJumpToFile={(path) => {
          if (path === "Caddyfile") setNav("global")
          else openSite(path)
        }}
        onNotify={notify}
      />

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={commands} />

      <ConfirmDialog
        open={resetConfirmOpen}
        onOpenChange={setResetConfirmOpen}
        icon={RotateCcw}
        tone="red"
        title="Reset draft to active revision?"
        description={`All ${pendingCount} unpublished change(s) in the draft will be discarded. This cannot be undone.`}
        confirmLabel="Discard draft changes"
        loading={resetting}
        onConfirm={handleResetDraft}
      />

      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(o) => !o && setPendingAction(null)}
        icon={AlertTriangle}
        tone="amber"
        title="Discard unsaved changes?"
        description="You have edits in the current editor that haven't been saved to the draft. Leaving will discard them."
        confirmLabel="Discard & continue"
        cancelLabel="Keep editing"
        onConfirm={() => {
          const action = pendingAction
          setPendingAction(null)
          setEditorDirty(false)
          action?.()
        }}
      />
    </div>
  )
}
