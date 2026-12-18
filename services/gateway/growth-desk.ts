/**
 * 运营专家的后台（2026-12-06）：编辑记忆、投稿队列、每晚简报、抖音只读适配器。
 *
 * 能力边界（事实，改之前先复核）：douyin-open-cli 1.0.12 只剩 `video list` / `video text` /
 * `user favorites` / `auth`。投稿、搜索、评论命令组在 2026-12-05 被官方移除。
 * 所以这里**没有任何发布动作**：队列的出口是「投稿包」，由账号主人在抖音 App 里手动发。
 *
 * 租户：一律由 session_id 反查（`u:<userId>`），呼叫方不能指定。队列按租户分档。
 * 抖音账号是一份全局登录态，只对 GROWTH_OWNER_TENANTS 内的租户开放。
 */
import { execFile } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"

export const GROWTH_WEIGHTS = { standalone: 30, opening: 25, emotion: 20, craft: 15, originality: 10 } as const
type Dimension = keyof typeof GROWTH_WEIGHTS
export const GROWTH_PRIORITY_SCORE = 75
export const GROWTH_RECUT_SCORE = 60
const QR_TTL_MS = 10 * 60 * 1000
const MAX_ITEMS = 500
const MAX_NOTES = 300
export const AI_LABEL_NOTICE = "发布时必须在抖音 App 里添加「内容由 AI 生成」标识。"

export interface QueueItem {
  id: string
  videoUrl: string
  coverUrl: string
  title: string
  caption: string
  hashtags: string[]
  track: "audience" | "portfolio"
  scores: Record<Dimension, number>
  total: number
  verdict: "priority" | "recut" | "rejected"
  reason: string
  evidence: string[]
  status: "candidate" | "dropped" | "published"
  publishedItemId?: string
  publishedSource?: "verified" | "user_reported"
  createdAt: string
  updatedAt: string
}

interface Desk {
  items: QueueItem[]
  notes: Array<{ at: string; kind: string; text: string }>
}

export interface GrowthDeps {
  resolveTenant: (sessionId: string) => Promise<string | null>
  /** 子代理会话 → 用户可见的主会话（opencode id），简报要送到主会话。 */
  parentSessionId: (sessionId: string) => string
  stateDir?: string
  ownerTenants?: string[]
  douyinBin?: string
  qrPublicBase?: string
  runCli?: (bin: string, args: string[]) => Promise<{ code: number; stdout: Buffer; stderr: string }>
  cron?: {
    create: (sessionId: string, cron: string, prompt: string) => Promise<{ id: number; nextFireAtMs: number | null }>
    list: (sessionId: string) => Array<{ id: number; prompt: string; cron: string }>
    remove: (sessionId: string, id: number) => Promise<unknown>
  }
}

class DeskError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message) }
}

const stateRoot = (deps: GrowthDeps) => deps.stateDir ?? process.env.GROWTH_STATE_DIR ?? "/opt/agent-harness/state/growth"
const deskPath = (deps: GrowthDeps, tenant: string) =>
  path.join(stateRoot(deps), `${createHash("sha256").update(tenant).digest("hex").slice(0, 24)}.json`)

function loadDesk(file: string): Desk {
  let raw: string
  try {
    raw = readFileSync(file, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { items: [], notes: [] }
    throw e
  }
  // 档案损坏时直接抛出：静默当成空队列会在下一次写入时抹掉历史。
  return JSON.parse(raw) as Desk
}

function saveDesk(file: string, desk: Desk): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`
  writeFileSync(tmp, JSON.stringify(desk), { mode: 0o600 })
  renameSync(tmp, file)
}

const text = (value: unknown, field: string, max: number, required = true): string => {
  const out = typeof value === "string" ? value.trim() : ""
  if (!out && required) throw new DeskError("missing_field", `缺少 ${field}`)
  if (out.length > max) throw new DeskError("field_too_long", `${field} 超过 ${max} 字`)
  return out
}

const httpUrl = (value: unknown, field: string, required = true): string => {
  const out = text(value, field, 2000, required)
  if (out && !/^https?:\/\/\S+$/.test(out)) throw new DeskError("invalid_url", `${field} 必须是真实的 http(s) 地址`)
  return out
}

const stringList = (value: unknown, field: string, max: number): string[] =>
  Array.isArray(value) ? value.slice(0, max).map((v) => text(v, field, 500)) : []

export function scoreCandidate(raw: unknown): Pick<QueueItem, "scores" | "total" | "verdict"> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const scores = {} as Record<Dimension, number>
  let weighted = 0
  for (const key of Object.keys(GROWTH_WEIGHTS) as Dimension[]) {
    const v = input[key]
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 10) {
      throw new DeskError("invalid_scores", `scores.${key} 必须是 0–10 的数字`)
    }
    scores[key] = v
    weighted += v * GROWTH_WEIGHTS[key]
  }
  const total = Math.round(weighted / 10)
  const verdict = total >= GROWTH_PRIORITY_SCORE ? "priority" : total >= GROWTH_RECUT_SCORE ? "recut" : "rejected"
  return { scores, total, verdict }
}

export function renderPackage(item: QueueItem): string {
  const tags = item.hashtags.map((t) => `#${t.replace(/^#/, "")}`).join(" ")
  return [
    `标题：${item.title}`,
    `文案：${item.caption}${tags ? ` ${tags}` : ""}`,
    `成片：[下载](${item.videoUrl})`,
    item.coverUrl ? `封面：[下载](${item.coverUrl})` : "封面：发布时从成片里选一帧",
    AI_LABEL_NOTICE,
    "发布方式：下载到手机，在抖音 App 里手动发布（官方命令行目前不支持投稿）。",
  ].join("\n")
}

function queueOp(deps: GrowthDeps, tenant: string, op: string, body: Record<string, unknown>) {
  const file = deskPath(deps, tenant)
  const desk = loadDesk(file)
  const now = new Date().toISOString()

  if (op === "queue_list") {
    const status = typeof body.status === "string" ? body.status : ""
    const items = desk.items.filter((i) => !status || i.status === status)
    return { items: items.slice(-50), total: items.length }
  }
  if (op === "queue_add") {
    const videoUrl = httpUrl(body.videoUrl, "videoUrl")
    // 去重按成片地址：淘汰过、发过的也算见过，要重评就传 rescore:true。
    const existing = desk.items.find((i) => i.videoUrl === videoUrl)
    if (existing && (existing.status === "published" || body.rescore !== true)) return { duplicate: true, item: existing }
    const evidence = stringList(body.evidence, "evidence", 20)
    if (!evidence.length) throw new DeskError("evidence_required", "evidence 至少一条：写实际看过/听过哪个时间段、看到什么")
    const score = scoreCandidate(body.scores)
    const track = body.track === "portfolio" ? "portfolio" : "audience"
    const publishable = score.verdict !== "rejected"
    const item: QueueItem = {
      id: existing?.id ?? `pub_${randomBytes(6).toString("hex")}`,
      videoUrl,
      coverUrl: httpUrl(body.coverUrl, "coverUrl", false),
      title: text(body.title, "title", 80, publishable),
      caption: text(body.caption, "caption", 1000, publishable),
      hashtags: stringList(body.hashtags, "hashtags", 10),
      track,
      ...score,
      reason: text(body.reason, "reason", 1000),
      evidence,
      status: publishable ? "candidate" : "dropped",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    desk.items = [...desk.items.filter((i) => i.id !== item.id), item].slice(-MAX_ITEMS)
    saveDesk(file, desk)
    return { duplicate: false, item, ...(publishable ? { package: renderPackage(item) } : {}) }
  }
  if (op === "queue_package" || op === "queue_drop" || op === "queue_published") {
    const item = desk.items.find((i) => i.id === body.id)
    if (!item) throw new DeskError("item_not_found", "队列里没有这个候选", 404)
    if (op === "queue_package") {
      if (item.status !== "candidate") throw new DeskError("not_a_candidate", `该条目状态是 ${item.status}`)
      return { item, package: renderPackage(item) }
    }
    if (op === "queue_drop") {
      if (item.status === "published") throw new DeskError("already_published", "已发布的条目不能淘汰")
      item.status = "dropped"
    } else {
      const publishedItemId = text(body.publishedItemId, "publishedItemId", 40, false)
      item.status = "published"
      item.publishedItemId = publishedItemId || undefined
      // 只有本机刚从 video list 读到过这个作品号才算核实，否则如实记为用户自报。
      item.publishedSource = publishedItemId && seenItemIds.get(tenant)?.has(publishedItemId) ? "verified" : "user_reported"
    }
    item.updatedAt = now
    saveDesk(file, desk)
    return { item }
  }
  if (op === "note_add") {
    desk.notes = [...desk.notes, { at: now, kind: text(body.kind, "kind", 40), text: text(body.text, "text", 2000) }].slice(-MAX_NOTES)
    saveDesk(file, desk)
    return { saved: true, count: desk.notes.length }
  }
  if (op === "note_list") {
    const kind = typeof body.kind === "string" ? body.kind : ""
    return { notes: desk.notes.filter((n) => !kind || n.kind === kind).slice(-40) }
  }
  throw new DeskError("unknown_op", `未知操作 ${op}`)
}

const BRIEF_MARK = "【每晚运营简报】"
const briefPrompt = `${BRIEF_MARK}请运营专家出今天的简报：从资料库里新增的成片挑投稿候选（最多 3 条，附投稿包），复盘已发作品，给一条下一轮选题建议。只出建议，不发起任何付费生成。`

async function briefOp(deps: GrowthDeps, sessionId: string, op: string, body: Record<string, unknown>) {
  if (!deps.cron) throw new DeskError("cron_unavailable", "定时任务不可用", 503)
  const target = deps.parentSessionId(sessionId)
  const mine = () => deps.cron!.list(target).filter((t) => t.prompt.startsWith(BRIEF_MARK))
  if (op === "brief_status") return { briefs: mine().map((t) => ({ id: t.id, cron: t.cron })) }
  for (const task of mine()) await deps.cron.remove(target, task.id)
  if (op === "brief_cancel") return { cancelled: true }
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(typeof body.time === "string" ? body.time : "")
  if (!match) throw new DeskError("invalid_time", "time 用 HH:MM（北京时间）")
  // 网关机器按 UTC 解释 cron；用户说的是北京时间。
  const offsetHours = Math.round(-new Date().getTimezoneOffset() / 60)
  const hour = (Number(match[1]) - 8 + offsetHours + 48) % 24
  const created = await deps.cron.create(target, `${Number(match[2])} ${hour} * * *`, briefPrompt)
  return { scheduled: true, id: created.id, beijingTime: match[0], nextFireAtMs: created.nextFireAtMs }
}

// ── 抖音只读适配器 ─────────────────────────────────────────

const seenItemIds = new Map<string, Set<string>>()

const defaultRunCli: NonNullable<GrowthDeps["runCli"]> = (bin, args) =>
  new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: 45_000, maxBuffer: 4 * 1024 * 1024, encoding: "buffer", env: { PATH: "/usr/local/bin:/usr/bin:/bin" } },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
        resolve({ code, stdout, stderr: stderr.toString("utf8").slice(-2000) })
      },
    )
  })

function parseEnvelope(stdout: Buffer): Record<string, unknown> {
  const raw = stdout.toString("utf8").trim()
  try {
    // 作品号是 19 位整数，超出 JS 安全整数：解析前先改成字符串。
    return JSON.parse(raw.replace(/([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"')) as Record<string, unknown>
  } catch {
    throw new DeskError("douyin_bad_output", "抖音命令行没有返回可解析的结果", 502)
  }
}

function collectItemIds(value: unknown, into: Set<string>, key = ""): void {
  if (typeof value === "string" && /item_?id/i.test(key)) into.add(value)
  else if (Array.isArray(value)) value.forEach((v) => collectItemIds(v, into, key))
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) collectItemIds(v, into, k)
}

const count = (value: unknown) => String(Math.min(30, Math.max(1, Math.trunc(Number(value) || 10))))

function douyinArgs(op: string, body: Record<string, unknown>): string[] {
  switch (op) {
    case "douyin_status": return ["auth", "status"]
    case "douyin_login_begin": return ["auth", "login", "--begin"]
    case "douyin_login_complete": return ["auth", "login", "--complete"]
    case "douyin_videos": return ["video", "list", "--count", count(body.count)]
    case "douyin_favorites": return ["user", "favorites", "--count", count(body.count)]
    case "douyin_text": {
      const id = typeof body.videoId === "string" ? body.videoId : ""
      if (!/^\d{5,30}$/.test(id)) throw new DeskError("invalid_video_id", "videoId 必须是真实查询结果里的数字作品号")
      return ["video", "text", "--data", JSON.stringify({ item_id: id })]
    }
    default: throw new DeskError("unknown_op", `未知操作 ${op}`)
  }
}

function pruneQr(dir: string): void {
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    const file = path.join(dir, name)
    try { if (Date.now() - statSync(file).mtimeMs > QR_TTL_MS) unlinkSync(file) } catch { /* 并发删除 */ }
  }
}

export function readGrowthQr(name: string, stateDir?: string): Buffer | null {
  if (!/^[a-f0-9]{32}\.png$/.test(name)) return null
  const file = path.join(stateRoot({ stateDir } as GrowthDeps), "qr", name)
  try {
    if (Date.now() - statSync(file).mtimeMs > QR_TTL_MS) return null
    return readFileSync(file)
  } catch {
    return null
  }
}

async function douyinOp(deps: GrowthDeps, tenant: string, op: string, body: Record<string, unknown>) {
  const owners = deps.ownerTenants ?? (process.env.GROWTH_OWNER_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  if (!owners.includes(tenant)) {
    throw new DeskError("douyin_owner_only", "抖音账号连接目前只对运营号主人开放；投稿队列和投稿包照常可用", 403)
  }
  const bin = deps.douyinBin ?? process.env.GROWTH_DOUYIN_BIN ?? ""
  if (!bin) throw new DeskError("douyin_unavailable", "这台服务器还没有接上抖音命令行", 503)
  const run = deps.runCli ?? defaultRunCli
  const result = await run(bin, douyinArgs(op, body))
  const envelope = parseEnvelope(result.stdout)
  const data = (envelope.data && typeof envelope.data === "object" ? envelope.data : {}) as Record<string, unknown>

  const failure = (envelope.error && typeof envelope.error === "object" ? envelope.error : {}) as { code?: unknown; message?: unknown }
  if (envelope.ok !== true) {
    // 错误详情带完整请求地址与设备参数，只透出错误码和一句原因。
    const code = typeof failure.code === "string" ? failure.code : "douyin_failed"
    throw new DeskError(code, typeof failure.message === "string" ? failure.message.slice(0, 300) : "抖音命令行报错", 502)
  }
  if (op === "douyin_videos") {
    const ids = seenItemIds.get(tenant) ?? new Set<string>()
    collectItemIds(envelope.data, ids)
    seenItemIds.set(tenant, ids)
  }
  if (op === "douyin_login_begin" && typeof data.qr_image_path === "string") {
    const png = await run(bin, ["__qr", data.qr_image_path])
    if (png.code !== 0 || png.stdout.length < 8) throw new DeskError("douyin_qr_unreadable", "登录二维码生成了但读不出来", 502)
    const dir = path.join(stateRoot(deps), "qr")
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    pruneQr(dir)
    const name = `${randomBytes(16).toString("hex")}.png`
    writeFileSync(path.join(dir, name), png.stdout, { mode: 0o600 })
    const base = (deps.qrPublicBase ?? process.env.GROWTH_QR_PUBLIC_BASE ?? "https://store.tinchak0207.xyz/agent/v1/growth-qr").replace(/\/+$/, "")
    return { status: data.status, expiresAt: data.expires_at, qrMarkdown: `![抖音登录二维码](${base}/${name})` }
  }
  // 登录回执里可能带路径一类的内部信息，只透出状态字段。
  if (op.startsWith("douyin_login") || op === "douyin_status") {
    const { qr_image_path: _p, qr_terminal: _t, ...safe } = data
    return { data: safe }
  }
  return { data: envelope.data }
}

export async function handleGrowthDesk(req: Request, deps: GrowthDeps): Promise<Response> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return Response.json({ ok: false, code: "bad_request", error: "invalid json body" }, { status: 400 })
  const sessionId = typeof body.session_id === "string" ? body.session_id : ""
  const op = typeof body.op === "string" ? body.op : ""
  const params = (body.params && typeof body.params === "object" ? body.params : {}) as Record<string, unknown>
  try {
    const tenant = sessionId ? await deps.resolveTenant(sessionId) : null
    if (!tenant) throw new DeskError("session_unknown", "无法确认当前账号", 404)
    const result = op.startsWith("douyin_")
      ? await douyinOp(deps, tenant, op, params)
      : op.startsWith("brief_")
        ? await briefOp(deps, sessionId, op, params)
        : queueOp(deps, tenant, op, params)
    return Response.json({ ok: true, result })
  } catch (e) {
    if (e instanceof DeskError) return Response.json({ ok: false, code: e.code, error: e.message }, { status: e.status })
    console.error(`[gateway] growth desk ${op} failed:`, e)
    return Response.json({ ok: false, code: "internal_error", error: "运营后台内部错误" }, { status: 500 })
  }
}
