import { AlertTriangle, Braces, FileText, Network, Plus, ScrollText, Settings2, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { CodeEditor } from "@/components/ui/code-editor"
import { Field, Input, Select, WordsInput } from "@/components/ui/input"
import { Badge, Callout, EmptyState, Panel, ProgressBar, Switch } from "@/components/ui/primitives"
import { api } from "@/lib/api"
import { useHotkey } from "@/lib/hooks"
import type { FileDetailResponse, FileDiff, GlobalFileView, GlobalLogView } from "@/lib/types"
import { cn } from "@/lib/utils"
import { FileDiffList } from "./DiffView"
import { type EditorMode, EditorToolbar, SaveButton, SettingRow, UnsavedBar } from "./EditorChrome"

const SECTIONS = [
  { id: "g-general", label: "General", icon: Settings2 },
  { id: "g-proxies", label: "Trusted proxies", icon: Network },
  { id: "g-logs", label: "Logging", icon: ScrollText },
  { id: "g-snippets", label: "Snippets", icon: Braces },
] as const

export function GlobalEditor({
  file,
  saving,
  onSaveGlobalView,
  onSaveRaw,
  onNotify,
  onDirtyChange,
}: {
  file: FileDetailResponse
  saving: boolean
  onSaveGlobalView: (gv: GlobalFileView) => Promise<void>
  onSaveRaw: (raw: string) => Promise<void>
  onNotify: (msg: string, isError?: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [mode, setMode] = useState<EditorMode>("visual")
  const [switching, setSwitching] = useState(false)
  const [gv, setGv] = useState<GlobalFileView | null>(file.globalView || null)
  const [rawText, setRawText] = useState(file.raw)
  const [dirtyMode, setDirtyMode] = useState<"none" | "visual" | "raw">("none")
  const [liveDiff, setLiveDiff] = useState<FileDiff>(file.diffFromActive)
  const [activeSnippet, setActiveSnippet] = useState(0)

  const resetFromFile = () => {
    setGv(file.globalView ? structuredClone(file.globalView) : null)
    setRawText(file.raw)
    setLiveDiff(file.diffFromActive)
    setDirtyMode("none")
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset local edits only when a different file/version is loaded
  useEffect(() => {
    resetFromFile()
    if (!file.globalView && file.parseError) setMode("raw")
  }, [file.path, file.raw, file.draftVersion])

  const dirty = dirtyMode !== "none"
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const switchTab = async (target: EditorMode) => {
    if (target === mode || switching) return
    setSwitching(true)
    try {
      if (dirtyMode === "visual" && gv && (target === "raw" || target === "diff")) {
        const res = await api.previewPatch({ path: "Caddyfile", baseRaw: file.raw, globalView: gv })
        setRawText(res.raw)
        setLiveDiff(res.diffFromActive)
      } else if (dirtyMode === "raw" && (target === "visual" || target === "diff")) {
        const res = await api.previewPatch({ path: "Caddyfile", baseRaw: file.raw, raw: rawText })
        if (res.globalView) setGv(res.globalView)
        setLiveDiff(res.diffFromActive)
      }
      setMode(target)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to parse main Caddyfile", true)
    } finally {
      setSwitching(false)
    }
  }

  const updateGv = (patch: Partial<GlobalFileView>) => {
    if (!gv) return
    setGv({ ...gv, ...patch })
    setDirtyMode("visual")
  }

  const updateLog = (idx: number, patch: Partial<GlobalLogView>) => {
    if (!gv) return
    const next = [...(gv.logs || [])]
    next[idx] = { ...next[idx], ...patch }
    updateGv({ logs: next })
  }

  const handleSave = async () => {
    if (saving) return
    if (mode === "raw" || dirtyMode === "raw" || !gv) {
      await onSaveRaw(rawText)
    } else {
      await onSaveGlobalView(gv)
    }
  }

  useHotkey("mod+s", () => void handleSave())

  const diffCount = liveDiff && liveDiff.status !== "unchanged" ? liveDiff.additions + liveDiff.deletions : 0
  const snippets = gv?.snippets || []
  const snippet = snippets[Math.min(activeSnippet, snippets.length - 1)]
  const snippetIdx = Math.min(activeSnippet, snippets.length - 1)

  const sectionCount: Record<string, number | undefined> = {
    "g-logs": gv?.logs?.length,
    "g-snippets": gv?.snippets?.length,
  }

  return (
    <div className="relative flex h-full flex-col animate-fade-in">
      <EditorToolbar
        icon={
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-500/25 bg-sky-500/10 text-sky-300">
            <FileText className="h-3.5 w-3.5" />
          </span>
        }
        title="Caddyfile"
        subtitle={`Global options & shared snippets · base rev #${file.baseRevision} · draft v${file.draftVersion}`}
        badges={
          <>
            {file.modified && <Badge variant="sky">Draft modified</Badge>}
            {dirty && <Badge variant="amber">Unsaved</Badge>}
          </>
        }
        mode={mode}
        onModeChange={switchTab}
        switching={switching}
        diffCount={diffCount}
        actions={<SaveButton saving={saving} dirty={dirty} onClick={handleSave} />}
      />
      <ProgressBar active={switching || saving} className="-mb-0.5" />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {file.parseError && (
          <div className="px-4 pt-3">
            <Callout tone="red" title="Parse error">
              <span className="font-mono text-[11px]">{file.parseError}</span>
            </Callout>
          </div>
        )}

        {mode === "visual" && !gv && (
          <EmptyState
            icon={AlertTriangle}
            title="Visual editor unavailable"
            description="The main Caddyfile could not be parsed into a structured view. Fix it in Raw mode first."
            action={
              <Button size="sm" variant="secondary" onClick={() => setMode("raw")}>
                Open Raw editor
              </Button>
            }
          />
        )}

        {mode === "visual" && gv && (
          <div className="mx-auto flex max-w-[1320px] gap-5 p-4 pb-20">
            {/* In-page section navigation */}
            <nav className="sticky top-4 hidden h-fit w-40 shrink-0 space-y-0.5 xl:block">
              <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                On this page
              </div>
              {SECTIONS.map((s) => (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  onClick={(e) => {
                    e.preventDefault()
                    document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }}
                  className="flex items-center gap-2 rounded px-2 py-1 text-[11.5px] text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                >
                  <s.icon className="h-3.5 w-3.5 text-zinc-600" />
                  {s.label}
                  {sectionCount[s.id] !== undefined && (
                    <span className="ml-auto text-[10px] text-zinc-600 tabular">{sectionCount[s.id]}</span>
                  )}
                </a>
              ))}
            </nav>

            <div className="min-w-0 flex-1 space-y-3">
              {/* General */}
              <div id="g-general" className="scroll-mt-4">
                <Panel icon={Settings2} title="General" flush>
                  <div className="divide-y divide-zinc-800/70">
                    <SettingRow
                      title="ACME contact email"
                      code="email"
                      description="Used for certificate registration and expiry notices"
                    >
                      <Input
                        className="max-w-md font-mono"
                        placeholder="admin@example.com"
                        value={gv.email || ""}
                        onChange={(e) => updateGv({ email: e.target.value })}
                      />
                    </SettingRow>
                    <SettingRow
                      title="Prometheus metrics"
                      code="metrics"
                      description="Expose global Caddy metrics"
                      control={
                        <Switch
                          checked={gv.metrics.enabled}
                          onCheckedChange={(enabled) => updateGv({ metrics: { ...gv.metrics, enabled } })}
                        />
                      }
                    >
                      <label
                        className={cn(
                          "flex w-fit items-center gap-2 text-[11.5px] text-zinc-300 cursor-pointer",
                          !gv.metrics.enabled && "pointer-events-none opacity-40"
                        )}
                      >
                        <Switch
                          checked={Boolean(gv.metrics.perHost)}
                          disabled={!gv.metrics.enabled}
                          onCheckedChange={(perHost) => updateGv({ metrics: { ...gv.metrics, perHost } })}
                        />
                        Split metrics by host <code className="text-[10px] text-zinc-500">per_host</code>
                      </label>
                    </SettingRow>
                  </div>
                </Panel>
              </div>

              {/* Trusted proxies */}
              <div id="g-proxies" className="scroll-mt-4">
                <Panel
                  icon={Network}
                  title="Trusted proxies & client IP"
                  description="combine / cloudflare modes require the matching IP-source plugins in the active binary"
                  actions={
                    <Switch
                      checked={gv.servers.enabled}
                      onCheckedChange={(enabled) =>
                        updateGv({
                          servers: { ...gv.servers, enabled, trustedMode: gv.servers.trustedMode || "combine" },
                        })
                      }
                    />
                  }
                  flush
                >
                  {gv.servers.enabled ? (
                    <div className="space-y-3 p-3 animate-fade-in">
                      <div className="flex flex-col gap-3 md:flex-row md:items-start">
                        <Field label="Source mode" code="trusted_proxies" className="md:w-[220px] md:shrink-0">
                          <Select
                            value={gv.servers.trustedMode || "combine"}
                            onChange={(e) => updateGv({ servers: { ...gv.servers, trustedMode: e.target.value } })}
                          >
                            <option value="combine">combine (Cloudflare + static)</option>
                            <option value="cloudflare">Cloudflare IPs only</option>
                            <option value="static">Static ranges only</option>
                            <option value="none">Disable trusted_proxies</option>
                          </Select>
                        </Field>

                        {gv.servers.trustedMode === "combine" && (
                          <Field label="Cloudflare ranges" className="md:shrink-0">
                            <label className="flex h-7 items-center gap-2 text-[11.5px] text-zinc-300 cursor-pointer">
                              <Switch
                                checked={Boolean(gv.servers.useCloudflare)}
                                onCheckedChange={(useCloudflare) =>
                                  updateGv({ servers: { ...gv.servers, useCloudflare } })
                                }
                              />
                              Include
                            </label>
                          </Field>
                        )}

                        {(gv.servers.trustedMode === "combine" || gv.servers.trustedMode === "static") && (
                          <Field label="Static trusted ranges" hint="Space-separated" className="md:flex-1">
                            <WordsInput
                              className="font-mono"
                              placeholder="private_ranges 127.0.0.1/8"
                              value={gv.servers.staticRanges}
                              onChange={(words) => updateGv({ servers: { ...gv.servers, staticRanges: words } })}
                            />
                          </Field>
                        )}
                      </div>

                      <Field
                        label="Client IP header priority"
                        code="client_ip_headers"
                        hint="Space-separated, highest priority first"
                      >
                        <WordsInput
                          className="font-mono"
                          placeholder="CF-Connecting-IP X-Forwarded-For"
                          value={gv.servers.clientIpHeaders}
                          onChange={(words) => updateGv({ servers: { ...gv.servers, clientIpHeaders: words } })}
                        />
                      </Field>
                    </div>
                  ) : (
                    <div className="px-3 py-2.5 text-[11px] text-zinc-500">
                      Disabled — no <code className="text-zinc-400">servers</code> block is emitted.
                    </div>
                  )}
                </Panel>
              </div>

              {/* Logs */}
              <div id="g-logs" className="scroll-mt-4">
                <Panel
                  icon={ScrollText}
                  title="Global logging policies"
                  description="Changing roll_size / roll_keep for an existing output file requires confirming a Caddy restart on publish"
                  actions={
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        updateGv({
                          logs: [
                            ...(gv.logs || []),
                            {
                              name: "custom_log",
                              outputFile: "/var/log/caddy/custom.log",
                              rollSize: "100MiB",
                              rollKeep: "10",
                            },
                          ],
                        })
                      }
                    >
                      <Plus /> Log policy
                    </Button>
                  }
                  flush
                >
                  {(gv.logs || []).length === 0 ? (
                    <EmptyState icon={ScrollText} title="No global log policies" className="py-6" />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[920px] text-left">
                        <thead className="border-b border-zinc-800 bg-zinc-900/40 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          <tr>
                            <th className="px-2 py-1.5 pl-3 font-semibold">Name</th>
                            <th className="px-2 py-1.5 font-semibold">Output file</th>
                            <th className="w-[96px] px-2 py-1.5 font-semibold">roll_size</th>
                            <th className="w-[72px] px-2 py-1.5 font-semibold">roll_keep</th>
                            <th className="px-2 py-1.5 font-semibold">include</th>
                            <th className="px-2 py-1.5 font-semibold">exclude</th>
                            <th className="w-9" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/60">
                          {(gv.logs || []).map((lg, idx) => (
                            <tr key={lg.id || idx} className="align-middle transition-colors hover:bg-zinc-900/30">
                              <td className="w-[150px] px-1.5 py-1 pl-3">
                                <Input
                                  className="font-mono text-emerald-300"
                                  value={lg.name}
                                  onChange={(e) => updateLog(idx, { name: e.target.value })}
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <Input
                                  className="font-mono"
                                  placeholder="(no file output)"
                                  value={lg.outputFile || ""}
                                  onChange={(e) => updateLog(idx, { outputFile: e.target.value })}
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <Input
                                  className="font-mono"
                                  placeholder="100MiB"
                                  value={lg.rollSize || ""}
                                  onChange={(e) => updateLog(idx, { rollSize: e.target.value })}
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <Input
                                  className="font-mono"
                                  placeholder="10"
                                  value={lg.rollKeep || ""}
                                  onChange={(e) => updateLog(idx, { rollKeep: e.target.value })}
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <WordsInput
                                  className="font-mono"
                                  placeholder="http.log.error"
                                  value={lg.include}
                                  onChange={(words) => updateLog(idx, { include: words })}
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <WordsInput
                                  className="font-mono"
                                  placeholder="http.log.access"
                                  value={lg.exclude}
                                  onChange={(words) => updateLog(idx, { exclude: words })}
                                />
                              </td>
                              <td className="px-1 py-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  className="hover:bg-red-500/10 hover:text-red-400"
                                  title="Remove log policy"
                                  onClick={() => updateGv({ logs: (gv.logs || []).filter((_, i) => i !== idx) })}
                                >
                                  <Trash2 />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              </div>

              {/* Snippets (master / detail) */}
              <div id="g-snippets" className="scroll-mt-4">
                <Panel
                  icon={Braces}
                  title="Shared snippets"
                  description="Importable by every site; {args[0]} placeholders are supported"
                  actions={
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        updateGv({ snippets: [...snippets, { name: "new_snippet", body: "header -Server" }] })
                        setActiveSnippet(snippets.length)
                      }}
                    >
                      <Plus /> Snippet
                    </Button>
                  }
                  flush
                >
                  {snippets.length === 0 ? (
                    <EmptyState icon={Braces} title="No shared snippets" className="py-6" />
                  ) : (
                    <div className="grid min-h-[320px] grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)]">
                      <div className="max-h-40 overflow-y-auto border-b border-zinc-800 py-1 md:max-h-[420px] md:border-r md:border-b-0">
                        {snippets.map((sn, i) => (
                          <button
                            key={sn.id || i}
                            type="button"
                            onClick={() => setActiveSnippet(i)}
                            className={cn(
                              "flex w-full items-center gap-2 border-l-2 px-2.5 py-1 text-left font-mono text-[11.5px] transition-colors cursor-pointer",
                              i === snippetIdx
                                ? "border-emerald-400 bg-zinc-900 text-zinc-50"
                                : "border-transparent text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
                            )}
                          >
                            <span className="truncate">({sn.name || "unnamed"})</span>
                            <span className="ml-auto shrink-0 text-[10px] text-zinc-600 tabular">
                              {sn.body.split("\n").length}L
                            </span>
                          </button>
                        ))}
                      </div>
                      {snippet && (
                        <div key={snippetIdx} className="flex min-w-0 flex-col gap-2 p-2.5 animate-fade-in">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs text-zinc-600">(</span>
                            <Input
                              className="h-7 min-w-0 max-w-56 flex-1 font-mono"
                              value={snippet.name}
                              onChange={(e) => {
                                const next = [...snippets]
                                next[snippetIdx] = { ...snippet, name: e.target.value }
                                updateGv({ snippets: next })
                              }}
                            />
                            <span className="font-mono text-xs text-zinc-600">)</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="ml-auto shrink-0 text-zinc-500 hover:bg-red-500/10 hover:text-red-400"
                              onClick={() => {
                                updateGv({ snippets: snippets.filter((_, i) => i !== snippetIdx) })
                                setActiveSnippet(Math.max(0, snippetIdx - 1))
                              }}
                            >
                              <Trash2 /> Delete
                            </Button>
                          </div>
                          <CodeEditor
                            className="flex-1"
                            minHeight={260}
                            value={snippet.body}
                            onChange={(body) => {
                              const next = [...snippets]
                              next[snippetIdx] = { ...snippet, body }
                              updateGv({ snippets: next })
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </Panel>
              </div>
            </div>
          </div>
        )}

        {mode === "raw" && (
          <div className="flex h-full flex-col gap-1.5 p-4 pb-16 animate-fade-in">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Editing the main Caddyfile source directly</span>
              <span className="font-mono tabular">{rawText.split("\n").length} lines</span>
            </div>
            <CodeEditor
              className="flex-1"
              value={rawText}
              onChange={(v) => {
                setRawText(v)
                setDirtyMode("raw")
              }}
            />
          </div>
        )}

        {mode === "diff" && (
          <div className="mx-auto max-w-[1200px] space-y-2 p-4 pb-16 animate-fade-in">
            <div className="text-[11px] text-zinc-500">
              Compared with the active running configuration (revision #{file.activeRevision})
            </div>
            <FileDiffList diffs={liveDiff.status === "unchanged" ? [] : [liveDiff]} />
          </div>
        )}
      </div>

      <UnsavedBar visible={dirty} saving={saving} onSave={handleSave} onDiscard={resetFromFile} />
    </div>
  )
}
