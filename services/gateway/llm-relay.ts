// 云端推理中转（本地 Agent 的受保护能力，2026-11-25）。
//
// 本地 OpenCode 的每个 provider 都把 baseURL 指向 `<云端>/agent/v1/llm/<providerID>/v1`，
// apiKey 只带用户自己的 sk-biz- key。真正的上游密钥（registry options.apiKey 的 {env:NAME}）只在这里解开、
// 只存在于云端进程，永不下发到用户机器。鉴权（Bearer sk-biz-）已在 router.ts 的统一闸门完成，
// 这里再做三件事：provider 白名单（只认 registry）、路径白名单、余额非正拒绝，然后原样流式转发。
// 每次调用写一行账（key 摘要/provider/model/status/用时），对账用；不记 prompt、不记响应正文。

import { appendFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { loadAgentModelRegistry } from "./model-registry.ts"
import { fetchBalance } from "./quota-ledger.ts"

const ALLOWED_PATHS = new Set(["chat/completions", "completions", "embeddings", "models", "responses"])
const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_CONCURRENT_PER_KEY = Number(process.env.EIMU_LLM_RELAY_CONCURRENCY || 8)
const RELAY_LEDGER = process.env.EIMU_LLM_RELAY_LEDGER || ""
const inflight = new Map<string, number>()

function err(status: number, message: string, code: string): Response {
  return Response.json({ error: { message, type: code, code } }, { status })
}

function resolveSecret(raw: unknown): string {
  if (typeof raw !== "string") return ""
  const m = /^\{env:([A-Z0-9_]+)\}$/.exec(raw.trim())
  return m ? process.env[m[1]] || "" : raw
}

function ledger(line: Record<string, unknown>): void {
  if (!RELAY_LEDGER) return
  try {
    appendFileSync(RELAY_LEDGER, JSON.stringify({ ts: new Date().toISOString(), ...line }) + "\n")
  } catch { /* 记账失败不挡调用；缺账由 /healthz 之外的巡检发现 */ }
}

export function isLlmRelayPath(pathname: string): boolean {
  return pathname.startsWith("/agent/v1/llm/")
}

export async function handleLlmRelay(req: Request, pathname: string, key: string): Promise<Response> {
  // /agent/v1/llm/<providerID>/v1/<rest...>
  const m = /^\/agent\/v1\/llm\/([A-Za-z0-9._-]{1,64})\/v1\/(.+)$/.exec(pathname)
  if (!m) return err(404, "unknown llm relay path", "not_found")
  const [, providerID, rest] = m
  if (!ALLOWED_PATHS.has(rest)) return err(404, "path not allowed", "not_found")
  const reg = loadAgentModelRegistry() as any
  const prov = reg?.providers?.[providerID]
  const baseURL = String(prov?.options?.baseURL || "").replace(/\/+$/, "")
  const upstreamKey = resolveSecret(prov?.options?.apiKey)
  if (!prov || !/^https?:\/\//.test(baseURL) || !upstreamKey) {
    return err(404, "provider not available", "not_found")
  }

  const keyId = createHash("sha256").update(key).digest("hex").slice(0, 12)
  if (req.method === "POST") {
    const balance = await fetchBalance(key)
    if (balance !== null && typeof balance === "number" && balance <= 0) {
      return err(402, "余额不足，请先充值", "insufficient_balance")
    }
  }
  const cur = inflight.get(keyId) || 0
  if (cur >= MAX_CONCURRENT_PER_KEY) return err(429, "too many concurrent requests", "rate_limited")

  let body: ArrayBuffer | undefined
  if (req.method === "POST") {
    body = await req.arrayBuffer()
    if (body.byteLength > MAX_BODY_BYTES) return err(413, "request body too large", "payload_too_large")
  } else if (req.method !== "GET") {
    return err(405, "method not allowed", "method_not_allowed")
  }
  let model = ""
  if (body) { try { model = String(JSON.parse(new TextDecoder().decode(body))?.model || "").slice(0, 80) } catch { /* 非 JSON 也转发 */ } }

  const headers = new Headers()
  headers.set("Authorization", `Bearer ${upstreamKey}`)
  const ct = req.headers.get("content-type")
  if (ct) headers.set("Content-Type", ct)
  headers.set("Accept", req.headers.get("accept") || "application/json")

  inflight.set(keyId, cur + 1)
  const t0 = Date.now()
  let done = false
  const release = (status: number | string) => {
    if (done) return
    done = true
    const n = (inflight.get(keyId) || 1) - 1
    if (n <= 0) inflight.delete(keyId); else inflight.set(keyId, n)
    ledger({ kind: "llm_relay", key: keyId, provider: providerID, path: rest, model, status, ms: Date.now() - t0 })
  }
  try {
    const up = await fetch(`${baseURL}/${rest}`, { method: req.method, headers, body, signal: AbortSignal.any([req.signal, AbortSignal.timeout(15 * 60_000)]) })
    const out = new Headers()
    for (const h of ["content-type", "cache-control"]) { const v = up.headers.get(h); if (v) out.set(h, v) }
    if (!up.body) { release(up.status); return new Response(null, { status: up.status, headers: out }) }
    // 流式透传；流结束/中断时才释放并发槽与记账。
    const reader = up.body.getReader()
    const stream = new ReadableStream({
      async pull(ctrl) {
        try {
          const { done: d, value } = await reader.read()
          if (d) { ctrl.close(); release(up.status); return }
          ctrl.enqueue(value)
        } catch (e) { release("stream_error"); ctrl.error(e) }
      },
      cancel(reason) { release("client_cancel"); return reader.cancel(reason) },
    })
    return new Response(stream, { status: up.status, headers: out })
  } catch (e) {
    release("upstream_error")
    return err(502, "upstream unavailable", "upstream_error")
  }
}
