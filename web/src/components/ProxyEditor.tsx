import { ChevronRight, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input, Select, WordsInput } from "@/components/ui/input"
import { Segmented, Switch } from "@/components/ui/primitives"
import type { HeaderOp, ReverseProxyView } from "@/lib/types"
import { cn } from "@/lib/utils"

/* ------------------------------------------------------------------ */
/* Header rules table                                                 */
/* ------------------------------------------------------------------ */

export function HeaderOpsEditor({
  label,
  code,
  ops,
  onChange,
}: {
  label: string
  code?: string
  ops: HeaderOp[]
  onChange: (ops: HeaderOp[]) => void
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
          {label}
          {code && <code className="rounded bg-zinc-900 px-1 py-px text-[10px] font-normal text-zinc-500">{code}</code>}
          <span className="text-zinc-600 tabular">({ops.length})</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onChange([...ops, { op: "set", field: "X-Custom", value: "" }])}
        >
          <Plus /> Rule
        </Button>
      </div>
      {ops.length > 0 && (
        <div className="overflow-hidden rounded-md border border-zinc-800">
          <div className="grid grid-cols-[84px_1fr_1fr_28px] gap-px border-b border-zinc-800 bg-zinc-900/60 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            <span className="px-2 py-1">Op</span>
            <span className="px-2 py-1">Header</span>
            <span className="px-2 py-1">Value</span>
            <span />
          </div>
          {ops.map((item, idx) => (
            <div
              key={item.id || idx}
              className="grid grid-cols-[84px_1fr_1fr_28px] items-center gap-1 border-b border-zinc-900 p-1 last:border-b-0"
            >
              <Select
                value={item.op}
                onChange={(e) => {
                  const next = [...ops]
                  next[idx] = { ...item, op: e.target.value as HeaderOp["op"] }
                  onChange(next)
                }}
                className="h-6 text-[11px]"
              >
                <option value="set">set</option>
                <option value="add">+ add</option>
                <option value="delete">− delete</option>
              </Select>
              <Input
                className="h-6 font-mono text-[11px]"
                placeholder="Header-Name"
                value={item.field}
                onChange={(e) => {
                  const next = [...ops]
                  next[idx] = { ...item, field: e.target.value }
                  onChange(next)
                }}
              />
              <Input
                className="h-6 font-mono text-[11px]"
                placeholder={item.op === "delete" ? "—" : "value"}
                disabled={item.op === "delete"}
                value={item.op === "delete" ? "" : item.value || ""}
                onChange={(e) => {
                  const next = [...ops]
                  next[idx] = { ...item, value: e.target.value }
                  onChange(next)
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="hover:bg-red-500/10 hover:text-red-400"
                onClick={() => onChange(ops.filter((_, i) => i !== idx))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Reverse proxy rules                                                */
/* ------------------------------------------------------------------ */

type HostMode = "client" | "upstream" | "custom"

const UPSTREAM_HOST = "{upstream_hostport}"
/** Real client IP, resolved through the global trusted_proxies / client_ip_headers settings. */
const CLIENT_IP = "{client_ip}"
const CLIENT_IP_HEADERS = ["X-Real-IP", "X-Forwarded-For"] as const
const IP_PLACEHOLDERS = new Set([CLIENT_IP, "{remote_host}", "{remote}", "{http.request.remote.host}"])
const WS_CLOSE_DELAY = "5m"

const isHostOp = (h: HeaderOp) => h.op === "set" && h.field.toLowerCase() === "host"
/** header_up rules managed by the "Forward client IP" switch. */
const isClientIpOp = (h: HeaderOp) =>
  h.op === "set" &&
  CLIENT_IP_HEADERS.some((f) => f.toLowerCase() === h.field.toLowerCase()) &&
  IP_PLACEHOLDERS.has(h.value || "")

const clientIpOps = (): HeaderOp[] => CLIENT_IP_HEADERS.map((field) => ({ op: "set", field, value: CLIENT_IP }))

/**
 * Recommended defaults for a new reverse_proxy: forward the real client IP,
 * flush immediately (SSE / streaming) and keep WebSockets open across reloads.
 */
export function defaultProxy(upstreams: string[] = ["127.0.0.1:8080"]): ReverseProxyView {
  return {
    upstreams,
    headersUp: clientIpOps(),
    flushInterval: "-1",
    streamCloseDelay: WS_CLOSE_DELAY,
  }
}

function hostModeOf(rp: ReverseProxyView): HostMode {
  const op = (rp.headersUp || []).find(isHostOp)
  if (!op) return "client"
  return op.value === UPSTREAM_HOST ? "upstream" : "custom"
}

export function hasHttpsUpstream(rp: ReverseProxyView) {
  return (rp.upstreams || []).some((u) => /^https:\/\//i.test(u)) || Boolean(rp.transport?.tls)
}

/**
 * Structured editor for a reverse_proxy directive: upstreams, Host passthrough,
 * client IP forwarding, streaming, upstream TLS, timeouts and custom header rules.
 * Frequently used options are surfaced as switches; everything maps 1:1 onto
 * header_up / flush_interval / transport http subdirectives.
 */
export function ProxyRulesEditor({
  value,
  onChange,
  matcher,
  onMatcherChange,
  showImports = true,
  defaultAdvancedOpen,
}: {
  value: ReverseProxyView
  onChange: (next: ReverseProxyView) => void
  /** When provided, an optional request matcher field is shown. */
  matcher?: string
  onMatcherChange?: (m: string) => void
  showImports?: boolean
  defaultAdvancedOpen?: boolean
}) {
  const rp = value
  const headersUp = rp.headersUp || []
  const hostOp = headersUp.find(isHostOp)
  const [hostMode, setHostMode] = useState<HostMode>(() => hostModeOf(rp))
  // Keep the UI mode in sync when the underlying value changes externally (e.g. Raw → Visual).
  const derivedMode = hostModeOf(rp)
  const effectiveMode: HostMode = derivedMode === "client" && hostMode === "custom" ? "custom" : derivedMode
  const realIp = headersUp.some(isClientIpOp)
  const streaming = rp.flushInterval === "-1"
  const websocket = Boolean(rp.streamCloseDelay)
  const https = hasHttpsUpstream(rp)
  const tr = rp.transport || {}

  const customUp = headersUp.filter((h) => !isHostOp(h) && !isClientIpOp(h))
  const [advanced, setAdvanced] = useState(
    defaultAdvancedOpen ??
      Boolean(
        tr.dialTimeout ||
          tr.readTimeout ||
          tr.writeTimeout ||
          customUp.length > 0 ||
          (rp.headersDown?.length ?? 0) > 0 ||
          (rp.flushInterval && !streaming) ||
          (rp.streamCloseDelay && rp.streamCloseDelay !== WS_CLOSE_DELAY)
      )
  )

  /** Rebuild headersUp as: [Host?] [client IP headers?] ...custom, preserving existing ids. */
  const writeHeaders = (next: { host?: string | null; realIp?: boolean; custom?: HeaderOp[] }) => {
    const host = next.host === undefined ? (hostOp?.value ?? null) : next.host
    const wantRealIp = next.realIp ?? realIp
    const custom = next.custom ?? customUp
    const out: HeaderOp[] = []
    if (host) out.push({ ...(hostOp || { op: "set", field: "Host" }), op: "set", value: host })
    if (wantRealIp) {
      // Keep existing rules (and their ids); add any that are missing.
      for (const def of clientIpOps()) {
        const existing = headersUp.find((h) => isClientIpOp(h) && h.field.toLowerCase() === def.field.toLowerCase())
        out.push(existing || def)
      }
    }
    out.push(...custom)
    onChange({ ...rp, headersUp: out })
  }

  const setTransport = (patch: Partial<NonNullable<ReverseProxyView["transport"]>>) => {
    const merged = { ...tr, ...patch }
    const empty =
      !merged.dialTimeout &&
      !merged.readTimeout &&
      !merged.writeTimeout &&
      !merged.tls &&
      !merged.tlsServerName &&
      !merged.tlsInsecureSkipVerify
    onChange({ ...rp, transport: empty && !rp.transport?.id ? undefined : merged })
  }

  return (
    <div className="space-y-3">
      {/* Upstreams */}
      <div className={cn("grid grid-cols-1 gap-2.5", onMatcherChange && "sm:grid-cols-[1fr_2fr]")}>
        {onMatcherChange && (
          <Field label="Matcher" hint="Optional, e.g. /api/* or @ws">
            <Input
              className="font-mono"
              placeholder="(all requests)"
              value={matcher || ""}
              onChange={(e) => onMatcherChange(e.target.value)}
            />
          </Field>
        )}
        <Field label="Upstreams" hint="Space or comma separated · https:// upstreams use TLS automatically">
          <WordsInput
            commas
            className="font-mono"
            placeholder="127.0.0.1:8080  https://app.internal"
            value={rp.upstreams}
            onChange={(upstreams) => onChange({ ...rp, upstreams })}
          />
        </Field>
      </div>

      {/* Host header */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
            Host header sent upstream
            <code className="rounded bg-zinc-900 px-1 py-px text-[10px] font-normal text-zinc-500">header_up Host</code>
          </span>
          <Segmented<HostMode>
            size="xs"
            value={effectiveMode}
            onChange={(m) => {
              setHostMode(m)
              if (m === "client") writeHeaders({ host: null })
              else if (m === "upstream") writeHeaders({ host: UPSTREAM_HOST })
              else writeHeaders({ host: hostOp && hostOp.value !== UPSTREAM_HOST ? hostOp.value : null })
            }}
            options={[
              { value: "client", label: "Client host", hint: "Pass the original Host header through (Caddy default)" },
              {
                value: "upstream",
                label: "Upstream host",
                hint: "Rewrite Host to the upstream address ({upstream_hostport})",
              },
              { value: "custom", label: "Custom", hint: "Send a fixed Host value" },
            ]}
          />
        </div>
        {effectiveMode === "custom" && (
          <Input
            className="font-mono animate-fade-in"
            placeholder="backend.example.com"
            autoFocus={!hostOp}
            value={hostOp?.value || ""}
            onChange={(e) => writeHeaders({ host: e.target.value || null })}
          />
        )}
        <p className="text-[10.5px] leading-4 text-zinc-600">
          {effectiveMode === "client"
            ? "Upstream receives the Host the visitor requested — right for local apps behind this domain."
            : effectiveMode === "upstream"
              ? "Upstream receives its own host:port — needed for most external / virtual-hosted HTTPS backends."
              : "Upstream receives exactly the value above."}
        </p>
      </div>

      {/* Quick toggles */}
      <div className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-md border border-zinc-800/80 bg-zinc-900/30 p-2.5 sm:grid-cols-2">
        <label
          className="flex items-start gap-2 text-[11.5px] text-zinc-300 cursor-pointer sm:col-span-2"
          title="X-Forwarded-Proto and X-Forwarded-Host are always added by Caddy; client IP is resolved via the global trusted_proxies / client_ip_headers settings."
        >
          <Switch className="mt-px" checked={realIp} onCheckedChange={(v) => writeHeaders({ realIp: v })} />
          <span>
            Forward client IP
            <span className="block font-mono text-[10px] text-zinc-500">
              header_up X-Real-IP {CLIENT_IP} · header_up X-Forwarded-For {CLIENT_IP}
            </span>
            <span className="block text-[10px] text-zinc-600">
              X-Forwarded-Proto / X-Forwarded-Host are added by Caddy automatically
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-[11.5px] text-zinc-300 cursor-pointer">
          <Switch
            className="mt-px"
            checked={websocket}
            onCheckedChange={(v) => onChange({ ...rp, streamCloseDelay: v ? WS_CLOSE_DELAY : "" })}
          />
          <span>
            WebSocket — survive config reloads
            <span className="block font-mono text-[10px] text-zinc-500">
              stream_close_delay {rp.streamCloseDelay || WS_CLOSE_DELAY}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-[11.5px] text-zinc-300 cursor-pointer">
          <Switch
            className="mt-px"
            checked={streaming}
            onCheckedChange={(v) => onChange({ ...rp, flushInterval: v ? "-1" : "" })}
          />
          <span>
            SSE / streaming (no buffering)
            <span className="block font-mono text-[10px] text-zinc-500">flush_interval -1</span>
          </span>
        </label>
        {https && (
          <>
            <label className="flex items-start gap-2 text-[11.5px] text-zinc-300 cursor-pointer animate-fade-in">
              <Switch
                className="mt-px"
                checked={Boolean(tr.tlsInsecureSkipVerify)}
                onCheckedChange={(v) => setTransport({ tlsInsecureSkipVerify: v })}
              />
              <span>
                Skip upstream certificate verification
                <span className="block font-mono text-[10px] text-zinc-500">tls_insecure_skip_verify</span>
              </span>
            </label>
            <div className="animate-fade-in">
              <Input
                className="font-mono"
                placeholder="TLS SNI (tls_server_name) — optional"
                value={tr.tlsServerName || ""}
                onChange={(e) => setTransport({ tlsServerName: e.target.value })}
              />
            </div>
          </>
        )}
      </div>

      {/* Advanced */}
      <button
        type="button"
        onClick={() => setAdvanced(!advanced)}
        className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-200 cursor-pointer"
      >
        <ChevronRight className={cn("h-3 w-3 transition-transform", advanced && "rotate-90")} />
        Timeouts, header rules{showImports ? " & snippets" : ""}
        {(customUp.length > 0 || (rp.headersDown?.length ?? 0) > 0) && (
          <span className="text-zinc-600 tabular">· {customUp.length + (rp.headersDown?.length ?? 0)} rules</span>
        )}
      </button>

      {advanced && (
        <div className="space-y-3 rounded-md border border-zinc-800/80 bg-zinc-900/30 p-2.5 animate-fade-in">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Field label="Dial" code="dial_timeout">
              <Input
                className="font-mono"
                placeholder="10s"
                value={tr.dialTimeout || ""}
                onChange={(e) => setTransport({ dialTimeout: e.target.value })}
              />
            </Field>
            <Field label="Read" code="read_timeout">
              <Input
                className="font-mono"
                placeholder="300s"
                value={tr.readTimeout || ""}
                onChange={(e) => setTransport({ readTimeout: e.target.value })}
              />
            </Field>
            <Field label="Write" code="write_timeout">
              <Input
                className="font-mono"
                placeholder="300s"
                value={tr.writeTimeout || ""}
                onChange={(e) => setTransport({ writeTimeout: e.target.value })}
              />
            </Field>
            <Field label="Flush interval" code="flush_interval">
              <Input
                className="font-mono"
                placeholder="(default)"
                value={rp.flushInterval || ""}
                onChange={(e) => onChange({ ...rp, flushInterval: e.target.value })}
              />
            </Field>
            <Field label="Stream close delay" code="stream_close_delay">
              <Input
                className="font-mono"
                placeholder="(close on reload)"
                value={rp.streamCloseDelay || ""}
                onChange={(e) => onChange({ ...rp, streamCloseDelay: e.target.value })}
              />
            </Field>
          </div>
          {showImports && (
            <Field
              label="Imported snippets"
              hint="Space separated snippet names, imported inside the reverse_proxy block"
            >
              <WordsInput
                className="font-mono"
                placeholder="snippet_name"
                value={(rp.imports || []).map((i) => i.name)}
                onChange={(names) => {
                  const existing = rp.imports || []
                  onChange({ ...rp, imports: names.map((name, idx) => ({ id: existing[idx]?.id, name })) })
                }}
              />
            </Field>
          )}
          <HeaderOpsEditor
            label="Extra request headers to upstream"
            code="header_up"
            ops={customUp}
            onChange={(custom) => writeHeaders({ custom })}
          />
          <HeaderOpsEditor
            label="Response headers from upstream"
            code="header_down"
            ops={rp.headersDown || []}
            onChange={(headersDown) => onChange({ ...rp, headersDown })}
          />
        </div>
      )}
    </div>
  )
}
