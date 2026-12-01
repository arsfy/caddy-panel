import type {
  AsyncTaskItem,
  AuditLogItem,
  CaddyBinaryItem,
  DeleteBinaryResult,
  Diagnostic,
  DraftOverview,
  ExportFormat,
  ExportSource,
  FileDetailResponse,
  FileDiff,
  GlobalFileView,
  HostDirectory,
  HostDirectoryListing,
  ImportApplyResult,
  ImportOptions,
  ImportPreview,
  LogRollChange,
  PluginSearchResult,
  ReverseProxyView,
  RevisionItem,
  RuntimeStatus,
  SiteFileView,
  ValidationReport,
} from "./types"

let csrfToken = ""

export function setCSRFToken(token: string) {
  csrfToken = token
}

export class ApiClientError extends Error {
  status: number
  code: string
  validation?: ValidationReport
  logRollChanges?: LogRollChange[]
  conflict?: Record<string, unknown>

  constructor(status: number, body: Record<string, unknown>) {
    super((body.message as string) || `Request failed (${status})`)
    this.status = status
    this.code = (body.code as string) || "ERROR"
    this.validation = body.validation as ValidationReport | undefined
    this.logRollChanges = body.logRollChanges as LogRollChange[] | undefined
    this.conflict = body.conflict as Record<string, unknown> | undefined
  }
}

// Global in-flight request tracking (drives the top progress bar).
let inflight = 0
const inflightListeners = new Set<() => void>()

function setInflight(delta: number) {
  inflight = Math.max(0, inflight + delta)
  for (const fn of inflightListeners) fn()
}

export function subscribeInflight(fn: () => void) {
  inflightListeners.add(fn)
  return () => {
    inflightListeners.delete(fn)
  }
}

export function getInflight() {
  return inflight
}

async function request<T>(path: string, init: RequestInit = {}, opts: { silent?: boolean } = {}): Promise<T> {
  if (opts.silent) return doRequest<T>(path, init)
  setInflight(1)
  try {
    return await doRequest<T>(path, init)
  } finally {
    setInflight(-1)
  }
}

async function doRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {})
  // Let the browser set the multipart boundary for FormData bodies.
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  if (csrfToken && init.method && init.method !== "GET") {
    headers.set("X-CSRF-Token", csrfToken)
  }

  const resp = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  })

  const text = await resp.text()
  let data: Record<string, unknown> = {}
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { message: text }
    }
  }

  if (!resp.ok) {
    throw new ApiClientError(resp.status, data)
  }
  return data as unknown as T
}

/** Download an attachment (bounded by the global progress indicator). */
async function download(path: string): Promise<{ blob: Blob; fileName: string; fileCount: number }> {
  setInflight(1)
  try {
    const resp = await fetch(`/api/v1${path}`, { credentials: "same-origin" })
    if (!resp.ok) {
      let data: Record<string, unknown> = {}
      try {
        data = await resp.json()
      } catch {
        data = { message: `Download failed (${resp.status})` }
      }
      throw new ApiClientError(resp.status, data)
    }
    const disposition = resp.headers.get("Content-Disposition") || ""
    const fileName = /filename="?([^";]+)"?/.exec(disposition)?.[1] || "caddy-panel-export"
    return {
      blob: await resp.blob(),
      fileName,
      fileCount: Number(resp.headers.get("X-Export-File-Count") || 0),
    }
  } finally {
    setInflight(-1)
  }
}

/** Trigger a browser download for a Blob. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function importForm(file: File, opts: ImportOptions, extra: Record<string, string> = {}) {
  const fd = new FormData()
  fd.append("file", file)
  fd.append("mode", opts.mode)
  fd.append("includeMain", String(opts.includeMain))
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return fd
}

export const api = {
  me: () => request<{ authenticated: boolean; username?: string; csrfToken?: string }>("/auth/me"),

  login: (username: string, password: string) =>
    request<{ authenticated: boolean; username: string; csrfToken: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),

  getDraft: () => request<DraftOverview>("/draft"),

  getDraftFile: (path: string) => request<FileDetailResponse>(`/draft/file?path=${encodeURIComponent(path)}`),

  previewPatch: (payload: {
    path: string
    baseRaw?: string
    raw?: string
    siteView?: SiteFileView
    globalView?: GlobalFileView
  }) =>
    request<{
      path: string
      raw: string
      disabled: boolean
      globalView?: GlobalFileView
      siteView?: SiteFileView
      diffFromBefore: FileDiff
      diffFromActive: FileDiff
    }>("/draft/preview-patch", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  saveDraft: (payload: {
    baseRevision: number
    draftVersion: number
    upserts?: {
      path: string
      raw?: string
      siteView?: SiteFileView
      globalView?: GlobalFileView
    }[]
    deletePaths?: string[]
  }) =>
    request<DraftOverview>("/draft", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  createSite: (payload: {
    baseRevision: number
    draftVersion: number
    fileName: string
    copyFromPath?: string
    addresses?: string[]
    mode?: string
    upstream?: string
    rootPath?: string
    hostDirectory?: HostDirectory
    redirectTo?: string
    proxy?: ReverseProxyView
  }) =>
    request<FileDetailResponse>("/draft/sites", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resetDraft: () => request<DraftOverview>("/draft/reset", { method: "POST" }),

  hostDirectories: (directory?: HostDirectory) => {
    const query = new URLSearchParams(directory && { root: directory.root, path: directory.path })
    return request<HostDirectoryListing>(`/host-directories?${query}`)
  },

  validateDraft: () => request<ValidationReport>("/draft/validate", { method: "POST" }),

  publish: (payload: { baseRevision: number; draftVersion: number; comment: string; confirmRestart?: boolean }) =>
    request<RevisionItem>("/publish", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listRevisions: () => request<{ revisions: RevisionItem[] }>("/revisions"),

  getRevision: (rev: number) =>
    request<{
      revision: RevisionItem
      files: { path: string; kind: string; content: string; disabled: boolean }[]
      diffsFromActive: FileDiff[]
      hasChanges: boolean
      requiresRestart: boolean
      logRollChanges?: LogRollChange[]
    }>(`/revisions/${rev}`),

  rollback: (rev: number, payload: { comment: string; confirmRestart?: boolean }) =>
    request<RevisionItem>(`/revisions/${rev}/rollback`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  searchPlugins: (q: string, refresh = false) =>
    request<PluginSearchResult>(`/plugins/packages?q=${encodeURIComponent(q)}${refresh ? "&refresh=true" : ""}`),

  startBuild: (payload: { caddyVersion: string; plugins: { packagePath: string; version?: string }[] }) =>
    request<AsyncTaskItem>("/plugins/builds", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listBinaries: () => request<{ binaries: CaddyBinaryItem[] }>("/binaries"),

  validateBinary: (binaryId: string) =>
    request<{
      ok: boolean
      diagnostics?: Diagnostic[]
      rawOutput?: string
      error?: string
    }>(`/binaries/${encodeURIComponent(binaryId)}/validate`, {
      method: "POST",
    }),

  switchBinary: (binaryId: string, confirm: boolean) =>
    request<AsyncTaskItem>(`/binaries/${encodeURIComponent(binaryId)}/switch`, {
      method: "POST",
      body: JSON.stringify({ confirm }),
    }),

  deleteBinary: (binaryId: string) =>
    request<DeleteBinaryResult>(`/binaries/${encodeURIComponent(binaryId)}`, {
      method: "DELETE",
    }),

  exportConfig: (params: { source: ExportSource; revision?: number; format: ExportFormat }) => {
    const q = new URLSearchParams({ source: params.source, format: params.format })
    if (params.source === "revision" && params.revision) q.set("revision", String(params.revision))
    return download(`/export?${q}`)
  },

  importPreview: (file: File, opts: ImportOptions) =>
    request<ImportPreview>("/import/preview", { method: "POST", body: importForm(file, opts) }),

  importApply: (file: File, opts: ImportOptions, baseRevision: number, draftVersion: number) =>
    request<ImportApplyResult>("/import/apply", {
      method: "POST",
      body: importForm(file, opts, { baseRevision: String(baseRevision), draftVersion: String(draftVersion) }),
    }),

  listTasks: () => request<{ tasks: AsyncTaskItem[] }>("/tasks"),

  getTask: (taskId: string, silent = false) =>
    request<AsyncTaskItem>(`/tasks/${encodeURIComponent(taskId)}`, {}, { silent }),

  runtimeStatus: (silent = false) => request<RuntimeStatus>("/runtime/status", {}, { silent }),

  listAuditLogs: () => request<{ logs: AuditLogItem[] }>("/audit-logs"),
}
