/**
 * 时间轴素材直读（PRD 十·P0「素材票据直读路由」）。
 *
 * 浏览器的 <video>/<img>/fetch 带不了 Authorization，且素材可能来自别的会话——
 * 所以票按「时间线所有者」签发，而不是按会话：
 *   POST /agent/v1/timelines/media-ticket        （Bearer，在 http.ts）→ { ticket, expires_in_ms }
 *   GET  /agent/v1/timeline-media/<tl>/<asset>?t=<ticket>   （本文件；Range、CORS 由网关总包装统一加）
 * 票只证明「这个所有者」；素材必须真在该所有者名下那条时间线的素材表里才放行，
 * 不能凭 asset_id 猜别人的文件。坏票、坏 id、不存在、越权一律 404，不泄露存在性。
 */
import path from "node:path"
import { UPLOADS_DIR } from "../constants-gateway.ts"
import { pruneExpiringMap } from "../auth-gw.ts"
import { getTimelineDoc } from "./store.ts"
import type { AssetRef } from "./core.ts"

export const MEDIA_TICKET_TTL_MS = 60 * 60 * 1000
const tickets = new Map<string, { owner: string; expiresAt: number }>()

export function issueMediaTicket(owner: string): string {
  pruneExpiringMap(tickets)
  const ticket = `mt_${crypto.randomUUID().replace(/-/g, "")}`
  tickets.set(ticket, { owner, expiresAt: Date.now() + MEDIA_TICKET_TTL_MS })
  return ticket
}

function ownerOfTicket(ticket: string): string | null {
  const rec = tickets.get(ticket)
  if (!rec) return null
  if (rec.expiresAt <= Date.now()) {
    tickets.delete(ticket)
    return null
  }
  return rec.owner
}

const notFound = () => new Response(JSON.stringify({ error: { message: "not found", type: "not_found", code: "not_found" } }), { status: 404, headers: { "Content-Type": "application/json" } })

/** 解析 Range: bytes=a-b / a- / -n；非法或多段返回 null（按整档 200 回，不报错）。 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!header) return null
  const m = header.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (m[1] === "" && m[2] === "")) return null
  let start: number
  let end: number
  if (m[1] === "") {
    const n = Number(m[2])
    if (n <= 0) return "unsatisfiable"
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start >= size || start > end) return "unsatisfiable"
  return { start, end }
}

/** 拒绝内网/回环/链路本地主机：generation 素材的上游 url 是 agent 工具回传的，仍按 SSRF 处理。 */
export function isPublicHttpsUrl(raw: string): URL | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== "https:" || u.username || u.password) return null
  const h = u.hostname.toLowerCase()
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return null
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number)
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return null
  }
  if (h.includes(":") || h.startsWith("[")) return null // IPv6 字面量一律不放
  return u
}

// 只列时间轴会用到的媒体类型（不引 uploads-media：它连带会话库，单测里加载不了）。
const MIME: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff2": "font/woff2",
}
const contentTypeForExt = (ext: string) => MIME[ext] ?? "application/octet-stream"

const segSafe = /^[\w.\- ]+$/

async function serveUpload(asset: AssetRef & { source: { type: "upload"; path: string } }, req: Request): Promise<Response> {
  const parts = asset.source.path.replace(/^\/+/, "").split("/")
  // 允许 uploads/<session>/<file>；也容忍 <session>/<file>
  const rel = parts[0] === "uploads" ? parts.slice(1) : parts
  if (rel.length !== 2 || !rel.every((p) => segSafe.test(p) && !p.includes(".."))) return notFound()
  const filePath = path.join(UPLOADS_DIR, rel[0], rel[1])
  if (!path.resolve(filePath).startsWith(path.resolve(UPLOADS_DIR) + path.sep)) return notFound()
  const file = Bun.file(filePath)
  if (!(await file.exists())) return notFound()
  const size = file.size
  const type = contentTypeForExt(path.extname(rel[1]).toLowerCase())
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" }
  const r = parseRange(req.headers.get("range"), size)
  if (r === "unsatisfiable") return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } })
  if (r) {
    return new Response(file.slice(r.start, r.end + 1), {
      status: 206,
      headers: { ...base, "Content-Range": `bytes ${r.start}-${r.end}/${size}`, "Content-Length": String(r.end - r.start + 1) },
    })
  }
  return new Response(file, { headers: { ...base, "Content-Length": String(size) } })
}

async function serveGeneration(asset: AssetRef & { source: { type: "generation"; task_id: string; url: string } }, req: Request): Promise<Response> {
  const u = isPublicHttpsUrl(asset.source.url)
  if (!u) return notFound()
  const headers = new Headers({ "Accept-Encoding": "identity" })
  for (const k of ["range", "if-range"]) {
    const v = req.headers.get(k)
    if (v) headers.set(k, v)
  }
  let up: Response
  try {
    // redirect:manual——白名单主机被诱导跳内网时直接当失败
    up = await fetch(u, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) })
  } catch {
    return new Response(JSON.stringify({ error: { message: "upstream unreachable", type: "upstream", code: "upstream_unreachable" } }), { status: 502, headers: { "Content-Type": "application/json" } })
  }
  if (up.status >= 300 && up.status < 400) return notFound()
  const out = new Headers()
  for (const k of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const v = up.headers.get(k)
    if (v) out.set(k, v)
  }
  if (!out.has("accept-ranges")) out.set("Accept-Ranges", "bytes")
  out.set("Cache-Control", "private, max-age=3600")
  return new Response(up.body, { status: up.status, headers: out })
}

export async function handleTimelineMedia(req: Request, pathname: string, url: URL): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return notFound()
  const m = pathname.match(/^\/agent\/v1\/timeline-media\/(tl_[A-Za-z0-9]{6,32})\/([A-Za-z0-9_.\-]{1,64})$/)
  if (!m) return notFound()
  const owner = ownerOfTicket(url.searchParams.get("t") ?? "")
  if (!owner) return notFound()
  let asset: AssetRef | undefined
  try {
    const doc = await getTimelineDoc(owner, m[1])
    asset = doc.assets[m[2]]
  } catch {
    return notFound()
  }
  if (!asset) return notFound()
  switch (asset.source.type) {
    case "upload":
      return serveUpload(asset as never, req)
    case "generation":
      return serveGeneration(asset as never, req)
    default:
      // library / timeline：当前没有按所有者解析字节的通道，如实 404（前端把片段标 unsupported，不画黑块）
      return notFound()
  }
}
