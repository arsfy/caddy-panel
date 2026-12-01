export interface DiffLine {
  type: "context" | "add" | "del"
  oldLine?: number
  newLine?: number
  content: string
}

export interface DiffHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  lines: DiffLine[]
}

export interface FileDiff {
  path: string
  status: "modified" | "added" | "deleted" | "unchanged"
  additions: number
  deletions: number
  unified: string
  hunks?: DiffHunk[]
}

export interface Diagnostic {
  file?: string
  line?: number
  message: string
  raw: string
}

export interface LogRollChange {
  filename: string
  oldSummary: string
  newSummary: string
}

export interface SiteSummary {
  path: string
  name: string
  disabled: boolean
  blockCount: number
  addresses: string[]
  modified: boolean
  isNew: boolean
  parseError?: string
}

export interface DraftOverview {
  baseRevision: number
  activeRevision: number
  isStale: boolean
  draftVersion: number
  updatedBy: string
  updatedAt: string
  hasUnpublishedChanges: boolean
  mainModified: boolean
  deletedPaths?: string[]
  sites: SiteSummary[]
}

export interface HeaderOp {
  id?: string
  op: "set" | "add" | "delete"
  field: string
  value?: string
  quote?: string
}

export interface NamedMatcherView {
  name: string
  type: string
  args?: string[]
  rawBlock?: string
}

export interface SnippetCallView {
  id?: string
  name: string
  args?: string[]
}

export interface ProxyTransportView {
  id?: string
  dialTimeout?: string
  readTimeout?: string
  writeTimeout?: string
  tls?: boolean
  tlsServerName?: string
  tlsInsecureSkipVerify?: boolean
}

export interface ReverseProxyView {
  upstreams: string[]
  imports?: SnippetCallView[]
  headersUp?: HeaderOp[]
  headersDown?: HeaderOp[]
  flushInterval?: string
  /** Keep WebSocket / streaming connections open this long after a config reload. */
  streamCloseDelay?: string
  transport?: ProxyTransportView
  extraRaw?: { id?: string; text: string }[]
}

export interface FileServerView {
  index?: string[]
  browse?: boolean
}

export interface HeaderBlockView {
  isBlock: boolean
  ops: HeaderOp[]
}

export interface RespondView {
  body?: string
  bodyQuote?: string
  status?: string
}

export interface RouteEntryView {
  id?: string
  kind:
    | "handle"
    | "handle_path"
    | "matcher"
    | "reverse_proxy"
    | "import"
    | "file_server"
    | "try_files"
    | "rewrite"
    | "redir"
    | "header"
    | "respond"
    | "metrics"
    | "raw"
  matcher?: string
  children?: RouteEntryView[]
  matcherDef?: NamedMatcherView
  proxy?: ReverseProxyView
  importName?: string
  importArgs?: string[]
  fileServer?: FileServerView
  tryFiles?: string[]
  rewriteTo?: string
  redirTo?: string
  redirCode?: string
  header?: HeaderBlockView
  respond?: RespondView
  rawName?: string
  rawText?: string
}

export interface SiteBlockView {
  id: string
  addresses: string[]
  commonLog: { id?: string; enabled: boolean; logName?: string }
  tls: { id?: string; mode: string; certFile?: string; keyFile?: string; raw?: string }
  root: { id?: string; enabled: boolean; matcher?: string; path?: string }
  encode: { id?: string; enabled: boolean; algorithms?: string[] }
  requestBody: { id?: string; enabled: boolean; maxSize?: string }
  customLog: { id?: string; enabled: boolean; outputFile?: string; rollSize?: string; rollKeep?: string }
  entries?: RouteEntryView[]
}

export interface SiteFileView {
  disabled: boolean
  effectiveRaw?: string
  enableDiff?: string
  blocks: SiteBlockView[]
}

export interface GlobalLogView {
  id?: string
  name: string
  outputFile?: string
  rollSize?: string
  rollKeep?: string
  rollKeepFor?: string
  include?: string[]
  exclude?: string[]
}

export interface GlobalFileView {
  hasGlobalBlock: boolean
  email?: string
  emailId?: string
  logs?: GlobalLogView[]
  metrics: { id?: string; enabled: boolean; perHost?: boolean }
  servers: {
    id?: string
    enabled: boolean
    trustedMode?: string
    useCloudflare?: boolean
    staticRanges?: string[]
    clientIpHeaders?: string[]
    rawBlock?: string
  }
  extraGlobal?: { id?: string; text: string }[]
  snippets?: { id?: string; name: string; body: string }[]
  imports?: { id?: string; pattern: string; args?: string[] }[]
  fallbackSites?: SiteBlockView[]
}

export interface FileDetailResponse {
  path: string
  kind: "main" | "site"
  raw: string
  activeRaw: string
  disabled: boolean
  modified: boolean
  globalView?: GlobalFileView
  siteView?: SiteFileView
  parseError?: string
  diffFromActive: FileDiff
  baseRevision: number
  activeRevision: number
  draftVersion: number
}

export interface ValidationReport {
  valid: boolean
  stage?: string
  diagnostics?: Diagnostic[]
  rawOutput?: string
  adaptedJson?: string
  diffs: FileDiff[]
  hasChanges: boolean
  requiresRestart: boolean
  logRollChanges?: LogRollChange[]
  caddyVersion?: string
  binarySha256?: string
}

export interface RevisionItem {
  id: number
  revisionNumber: number
  source: string
  comment: string
  caddyVersion: string
  binarySha256: string
  restarted: boolean
  isActive: boolean
  rollbackFrom?: number | null
  createdBy: string
  createdAt: string
}

export interface PluginPackage {
  path: string
  version?: string
  updated?: string
  downloads: number
  description?: string
  modules: { name: string; docs?: string }[]
  required?: boolean
}

export interface PluginSearchResult {
  packages: PluginPackage[]
  total: number
  updatedAt?: string
  cached: boolean
  offlineStale?: boolean
  offlineError?: string
}

export interface CaddyBinaryItem {
  id: number
  binaryId: string
  caddyVersion: string
  requestedVersion: string
  pluginsJson: string
  modulesJson: string
  sha256: string
  sizeBytes: number
  storagePath: string
  source: string
  isActive: boolean
  lastValidatedRev?: number | null
  createdAt: string
}

export interface DeleteBinaryResult {
  binaryId: string
  freedBytes: number
  /** A staged copy existed in the Caddy container and was removed. */
  removedStaged: boolean
  removedBuildArtifacts: boolean
}

export interface AsyncTaskItem {
  id: number
  taskId: string
  taskType: "build" | "switch"
  status: "pending" | "running" | "succeeded" | "failed" | "rolled_back"
  paramsJson: string
  resultJson?: string | null
  logText: string
  errorMessage?: string | null
  binaryId?: string | null
  startedAt?: string | null
  finishedAt?: string | null
  createdBy: string
  createdAt: string
}

export interface RuntimeStatus {
  supervisor?: {
    running: boolean
    pid: number
    startedAt?: string
    uptimeSeconds: number
    activeRevision: number
    activeBinaryId: string
    binaryPath: string
    binarySha256: string
    caddyVersion: string
    adminSocket: string
    modules?: { name: string; version?: string; standard: boolean }[]
    lastError?: string
    recentLogs?: string[]
  }
  supervisorError?: string
  activeRevision?: RevisionItem
  activeBinary?: CaddyBinaryItem
  operationLock: {
    locked: boolean
    operation?: string
    actor?: string
    taskId?: string
    startedAt?: string
  }
}

export interface AuditLogItem {
  id: number
  action: string
  target: string
  status: string
  summary: string
  actor: string
  ipAddress: string
  createdAt: string
}
export type HostDirectory = {
  root: string
  path: string
}

export type HostDirectoryListing = {
  /** `host` marks the whole-filesystem root ("/") enabled by the agent's -allow-any-path. */
  roots: { path: string; managed: boolean; host?: boolean }[]
  names: string[]
  /** Whether the listed directory itself may be selected (and why not). */
  selectable?: boolean
  reason?: string
  listingError?: string
}

export type ExportSource = "draft" | "active" | "revision"
export type ExportFormat = "zip" | "tar.gz"

export interface ImportOptions {
  mode: "merge" | "replace"
  includeMain: boolean
}

export interface ImportFilePlan {
  path: string
  kind: "main" | "site"
  status: "added" | "modified" | "unchanged" | "deleted" | "ignored"
  disabled?: boolean
  addresses?: string[]
  parseError?: string
  note?: string
  diff: FileDiff
}

export interface ImportPreview {
  mode: ImportOptions["mode"]
  includeMain: boolean
  hasMain: boolean
  manifest?: {
    source: string
    revision?: number
    draftVersion?: number
    exportedAt: string
    exportedBy: string
  }
  files: ImportFilePlan[]
  skipped: { name: string; reason: string }[]
  warnings: string[]
  added: number
  modified: number
  deleted: number
  unchanged: number
  hasChanges: boolean
  baseRevision: number
  draftVersion: number
}

export interface ImportApplyResult {
  preview: ImportPreview
  draft: DraftOverview
}
