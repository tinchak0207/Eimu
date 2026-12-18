/**
 * timeline-v2 存储层：权威存储在网关（agent 写入的热路径）。
 * 布局：$WORKSPACE_DIR/timelines-v2/<owner_hash>/<timeline_id>/{current.json, versions/<n>.json, log.jsonl}
 * 只做：存文档、校验 op、保存版本、乐观锁、决策日志。零渲染算力（方案乙）。
 * 每个写入必须带 timeline_id + base_version：版本对不上 → TimelineConflictError（409），
 * 附最新版本号与这段期间的 diff；不存在的 timeline_id 一律拒绝，绝不在别的时间线上造平行片段。
 */
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createHash, randomBytes } from "node:crypto"
import path from "node:path"
import {
  type ApplyResult,
  type AspectName,
  type DocDiff,
  type TimelineDoc,
  type TimelineOp,
  TimelineOpError,
  applyOps as coreApplyOps,
  cloneDoc,
  diffDocs,
  docDuration,
  emptyDoc,
  validateDoc,
  TIMELINE_SCHEMA,
} from "./core.ts"

const KEEP_RECENT = 20
const MILESTONE_EVERY = 10
export const MAX_OPS_PER_BATCH = 200
export const MAX_DOC_BYTES = 2 * 1024 * 1024
const UNFILED = "_unfiled"

export function workspaceDir(): string {
  return process.env.WORKSPACE_DIR || "/opt/agent-harness/workspace"
}
function rootDir(): string {
  return path.join(workspaceDir(), "timelines-v2")
}

export class TimelineConflictError extends Error {
  latest_version: number
  diff: DocDiff | null
  constructor(latest: number, diff: DocDiff | null) {
    super(`版本冲突：最新版本是 v${latest}，请先重新读取再改`)
    this.name = "TimelineConflictError"
    this.latest_version = latest
    this.diff = diff
  }
}
export class TimelineNotFoundError extends Error {
  constructor(m: string) {
    super(m)
    this.name = "TimelineNotFoundError"
  }
}
export class TimelineBadRequestError extends Error {
  constructor(m: string) {
    super(m)
    this.name = "TimelineBadRequestError"
  }
}

export type Actor = "agent" | "human" | "system"

export interface LogEntry {
  at: string
  version: number
  actor: Actor
  reason: string
  summary: string
  added: string[]
  removed: string[]
  modified: string[]
  op_count: number
  cost_delta: number
}

export interface TimelineSummary {
  id: string
  project_id: string
  title: string
  version: number
  duration: number
  item_count: number
  aspect: AspectName
  updated_at: string
}

/** 变更事件发射器：index.ts 注入（照 director-emit 的 setDirectorEmitter；本档不 import index 防环） */
export type TimelineEmitter = (sid: string, name: string, data: unknown) => void
let emitFn: TimelineEmitter | null = null
export function setTimelineEmitter(fn: TimelineEmitter | null): void {
  emitFn = fn
}
function emit(sid: string | undefined, name: string, data: unknown): void {
  if (!sid || !emitFn) return
  try {
    emitFn(sid, name, data)
  } catch {
    /* 事件发射失败不挡写入路径 */
  }
}

/** agent 的 workspace_focus：发 workspace.focus 帧（前端按「不打断保护」规则决定何时真切）。 */
export function emitWorkspaceFocus(sid: string, data: { surface: "canvas" | "timeline"; timeline_id?: string }): void {
  emit(sid, "workspace.focus", data)
}

// ── 路径 / 身份 ─────────────────────────────────────────────────────────────

export function ownerHash(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 16)
}

function assertTimelineId(id: string): void {
  if (typeof id !== "string" || !/^tl_[A-Za-z0-9]{6,32}$/.test(id)) throw new TimelineBadRequestError("timeline_id 格式必须是 tl_xxxxxx")
}
function assertProjectId(id: string): void {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TimelineBadRequestError("project_id 只允许字母数字 _ -（≤64）")
}

function tlDir(owner: string, id: string): string {
  assertTimelineId(id)
  return path.join(rootDir(), owner, id)
}
const currentPath = (o: string, id: string) => path.join(tlDir(o, id), "current.json")
const versionPath = (o: string, id: string, v: number) => path.join(tlDir(o, id), "versions", `${v}.json`)
const logPath = (o: string, id: string) => path.join(tlDir(o, id), "log.jsonl")
const originPath = (o: string, id: string) => path.join(tlDir(o, id), "origin.json")

/** 时间线出生的会话（旁文件，不进文档 schema）。浏览器按会话过滤靠它：别的会话建的、测试残留的，不许冒充本会话的成片。 */
async function readOriginSid(owner: string, id: string): Promise<string | null> {
  try {
    const j = JSON.parse(await readFile(originPath(owner, id), "utf-8")) as { sid?: unknown }
    return typeof j.sid === "string" ? j.sid : null
  } catch {
    return null
  }
}

export function newTimelineId(): string {
  return `tl_${randomBytes(6).toString("hex")}`
}

// ── 串行锁（每条时间线一把） ─────────────────────────────────────────────────

const locks = new Map<string, { tail: Promise<void>; pending: number }>()
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let entry = locks.get(key)
  if (!entry) {
    entry = { tail: Promise.resolve(), pending: 0 }
    locks.set(key, entry)
  }
  entry.pending++
  const prev = entry.tail
  let release!: () => void
  entry.tail = new Promise<void>((r) => (release = r))
  await prev.catch(() => {})
  try {
    return await fn()
  } finally {
    release()
    entry.pending--
    if (entry.pending === 0) locks.delete(key)
  }
}

// ── 持久化 ──────────────────────────────────────────────────────────────────

async function readDoc(file: string): Promise<TimelineDoc | null> {
  try {
    return JSON.parse(await readFile(file, "utf-8")) as TimelineDoc
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null
    throw e
  }
}

async function loadCurrent(owner: string, id: string): Promise<TimelineDoc> {
  const doc = await readDoc(currentPath(owner, id))
  if (!doc) throw new TimelineNotFoundError(`时间线不存在：${id}`)
  return doc
}

async function persist(owner: string, doc: TimelineDoc): Promise<void> {
  const body = JSON.stringify(doc, null, 2)
  if (Buffer.byteLength(body) > MAX_DOC_BYTES) throw new TimelineBadRequestError(`时间线文档超过 ${MAX_DOC_BYTES / 1024 / 1024}MB 上限`)
  await mkdir(path.join(tlDir(owner, doc.id), "versions"), { recursive: true })
  await writeFile(versionPath(owner, doc.id, doc.version), body, "utf-8")
  await writeFile(currentPath(owner, doc.id), body, "utf-8")
  await prune(owner, doc.id, doc.version)
}

async function appendLog(owner: string, id: string, entry: LogEntry): Promise<void> {
  await appendFile(logPath(owner, id), JSON.stringify(entry) + "\n", "utf-8")
}

async function prune(owner: string, id: string, latest: number): Promise<void> {
  const dir = path.join(tlDir(owner, id), "versions")
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return
  }
  for (const name of names) {
    const m = name.match(/^(\d+)\.json$/)
    if (!m) continue
    const v = Number(m[1])
    if (!(v > latest - KEEP_RECENT || v % MILESTONE_EVERY === 0)) await rm(path.join(dir, name), { force: true }).catch(() => {})
  }
}

// ── 公开函数面 ──────────────────────────────────────────────────────────────

export interface CreateArgs { project_id?: string; title?: string; aspect?: AspectName; fps?: number }

export async function createTimeline(owner: string, args: CreateArgs = {}, ctx: { sid?: string; actor?: Actor } = {}): Promise<TimelineDoc> {
  const project_id = args.project_id || UNFILED
  assertProjectId(project_id)
  const id = newTimelineId()
  const doc = emptyDoc({ id, project_id, title: args.title?.trim().slice(0, 80) || undefined, aspect: args.aspect, fps: args.fps, now: new Date().toISOString() })
  const issues = validateDoc(doc)
  if (issues.length) throw new TimelineBadRequestError(issues[0].message)
  await withLock(`${owner}/${id}`, async () => {
    await persist(owner, doc)
    if (ctx.sid) await writeFile(originPath(owner, id), JSON.stringify({ sid: ctx.sid }), "utf-8")
    await appendLog(owner, id, { at: doc.updated_at, version: 1, actor: ctx.actor ?? "agent", reason: "create", summary: "新建时间线", added: [], removed: [], modified: [], op_count: 0, cost_delta: 0 })
  })
  emit(ctx.sid, "timeline.updated", { timeline_id: id, version: 1, actor: ctx.actor ?? "agent", diff_summary: "新建时间线", created: true, project_id })
  return doc
}

export async function getTimelineDoc(owner: string, id: string): Promise<TimelineDoc> {
  return loadCurrent(owner, id)
}

export async function listTimelines(owner: string, projectId?: string, onlySid?: string): Promise<TimelineSummary[]> {
  let ids: string[] = []
  try {
    ids = await readdir(path.join(rootDir(), owner))
  } catch {
    return []
  }
  const out: TimelineSummary[] = []
  for (const id of ids) {
    if (!/^tl_[A-Za-z0-9]{6,32}$/.test(id)) continue
    const doc = await readDoc(currentPath(owner, id)).catch(() => null)
    if (!doc) continue
    // 按项目过滤时，「未分类」一并带上：agent 建时间线时并不知道浏览器里的项目 id，建出来永远是 UNFILED，
    // 只按精确项目过滤会让工作面永远显示「还没有时间线」（2026-11-29 暴君实测的空白卡就是它）。
    if (projectId && doc.project_id !== projectId && doc.project_id !== UNFILED) continue
    // 会话范围（浏览器工作面用）：只列「本会话建的」。没有出生记录的老时间线一律不列——
    // 它们不是这次对话剪出来的，摆在成片旁边就是欺骗（2026-11-29 西幻成片旁边挂着「海边 vlog」）。
    if (onlySid && (await readOriginSid(owner, doc.id)) !== onlySid) continue
    out.push({
      id: doc.id, project_id: doc.project_id, title: doc.title, version: doc.version, duration: docDuration(doc),
      item_count: doc.tracks.reduce((n, t) => n + t.items.length, 0), aspect: doc.canvas.aspect, updated_at: doc.updated_at,
    })
  }
  return out.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
}

async function conflict(owner: string, current: TimelineDoc, base: number): Promise<TimelineConflictError> {
  const baseDoc = Number.isInteger(base) ? await readDoc(versionPath(owner, current.id, base)).catch(() => null) : null
  return new TimelineConflictError(current.version, baseDoc ? diffDocs(baseDoc, current) : null)
}

export interface WriteCtx { sid?: string; actor?: Actor; reason?: string }
export interface WriteResult { doc: TimelineDoc; version: number; diff: DocDiff; added: string[]; removed: string[]; modified: string[] }

async function commit(owner: string, before: TimelineDoc, next: TimelineDoc, ctx: WriteCtx, opCount: number, opsForEvent?: TimelineOp[]): Promise<WriteResult> {
  next.version = before.version + 1
  next.updated_at = new Date().toISOString()
  next.id = before.id
  next.project_id = before.project_id
  const issues = validateDoc(next)
  if (issues.length) throw new TimelineBadRequestError(`落盘前校验失败：${issues.slice(0, 3).map((i) => i.message).join("；")}`)
  const diff = diffDocs(before, next)
  await persist(owner, next)
  await appendLog(owner, next.id, {
    at: next.updated_at, version: next.version, actor: ctx.actor ?? "agent", reason: ctx.reason ?? "", summary: diff.summary,
    added: diff.added, removed: diff.removed, modified: diff.modified, op_count: opCount, cost_delta: 0,
  })
  emit(ctx.sid, "timeline.updated", {
    timeline_id: next.id, version: next.version, actor: ctx.actor ?? "agent", diff_summary: diff.summary,
    ...(opsForEvent && opsForEvent.length <= 40 ? { ops: opsForEvent } : {}),
  })
  return { doc: next, version: next.version, diff, added: diff.added, removed: diff.removed, modified: diff.modified }
}

export async function applyTimelineOps(
  owner: string, id: string, args: { base_version: number; ops: TimelineOp[] }, ctx: WriteCtx = {},
): Promise<WriteResult & { applied: ApplyResult }> {
  if (!Array.isArray(args.ops) || args.ops.length === 0) throw new TimelineBadRequestError("ops 必须是非空数组")
  if (args.ops.length > MAX_OPS_PER_BATCH) throw new TimelineBadRequestError(`单批最多 ${MAX_OPS_PER_BATCH} 条 op`)
  if (!Number.isInteger(args.base_version)) throw new TimelineBadRequestError("base_version 必填（整数）")
  return withLock(`${owner}/${id}`, async () => {
    const cur = await loadCurrent(owner, id)
    if (cur.version !== args.base_version) throw await conflict(owner, cur, args.base_version)
    const applied = coreApplyOps(cur, args.ops)
    const res = await commit(owner, cur, applied.doc, ctx, args.ops.length, args.ops)
    return { ...res, applied }
  })
}

export async function writeTimelineDoc(owner: string, id: string, args: { base_version: number; doc: TimelineDoc }, ctx: WriteCtx = {}): Promise<WriteResult> {
  if (!Number.isInteger(args.base_version)) throw new TimelineBadRequestError("base_version 必填（整数）")
  if (!args.doc || typeof args.doc !== "object") throw new TimelineBadRequestError("doc 必填")
  if (args.doc.schema !== TIMELINE_SCHEMA) throw new TimelineBadRequestError(`doc.schema 必须是 ${TIMELINE_SCHEMA}`)
  if (args.doc.id !== id) throw new TimelineBadRequestError(`doc.id（${args.doc.id}）与目标 timeline_id（${id}）不一致，拒绝写入（防平行文档）`)
  return withLock(`${owner}/${id}`, async () => {
    const cur = await loadCurrent(owner, id)
    if (cur.version !== args.base_version) throw await conflict(owner, cur, args.base_version)
    const next = cloneDoc(args.doc)
    next.title = typeof next.title === "string" && next.title.trim() ? next.title.trim().slice(0, 80) : cur.title
    return commit(owner, cur, next, ctx, 0)
  })
}

export interface VersionSummary { version: number; at: string; actor: Actor; reason: string; summary: string }

export async function getLog(owner: string, id: string): Promise<LogEntry[]> {
  await loadCurrent(owner, id)
  try {
    const raw = await readFile(logPath(owner, id), "utf-8")
    return raw.split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogEntry)
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return []
    throw e
  }
}

export async function listVersions(owner: string, id: string): Promise<VersionSummary[]> {
  const log = await getLog(owner, id)
  const kept = new Set<number>()
  try {
    for (const n of await readdir(path.join(tlDir(owner, id), "versions"))) {
      const m = n.match(/^(\d+)\.json$/)
      if (m) kept.add(Number(m[1]))
    }
  } catch { /* 无版本目录 */ }
  return log.filter((e) => kept.has(e.version)).map((e) => ({ version: e.version, at: e.at, actor: e.actor, reason: e.reason, summary: e.summary }))
}

export async function getVersionDoc(owner: string, id: string, v: number): Promise<TimelineDoc> {
  await loadCurrent(owner, id)
  const d = await readDoc(versionPath(owner, id, v))
  if (!d) throw new TimelineNotFoundError(`版本 v${v} 不存在（可能已被保留策略清理）`)
  return d
}

export async function diffVersions(owner: string, id: string, a: number, b: number): Promise<DocDiff> {
  return diffDocs(await getVersionDoc(owner, id, a), await getVersionDoc(owner, id, b))
}

/** 回滚＝新版本（append-only 版本链），内容取自旧版 */
export async function restoreVersion(owner: string, id: string, args: { version: number; base_version: number }, ctx: WriteCtx = {}): Promise<WriteResult> {
  return withLock(`${owner}/${id}`, async () => {
    const cur = await loadCurrent(owner, id)
    if (cur.version !== args.base_version) throw await conflict(owner, cur, args.base_version)
    const old = await readDoc(versionPath(owner, id, args.version))
    if (!old) throw new TimelineNotFoundError(`版本 v${args.version} 不存在（可能已被保留策略清理）`)
    return commit(owner, cur, cloneDoc(old), { ...ctx, reason: ctx.reason || `回滚到 v${args.version}` }, 0)
  })
}

export async function deleteTimeline(owner: string, id: string): Promise<void> {
  await withLock(`${owner}/${id}`, async () => {
    await loadCurrent(owner, id)
    await rm(tlDir(owner, id), { recursive: true, force: true })
  })
}

export { TimelineOpError }

// ── 浏览器上行摘要（PRD 6.6）：人在看哪、选了什么 ──────────────────────────────
// 前端防抖后推上来；agent 读 timeline_v2_get 时一并拿到，并按规则解析「这段」。
// 只放内存：它是「此刻的视线」，不是文档状态，进程重启丢失无害（前端下一次操作会重推）。

export interface UiContext {
  surface: "canvas" | "timeline"
  timeline_id: string | null
  version: number | null
  playhead: number
  selected_item_ids: string[]
  range: { start: number; end: number } | null
  at: number
}

const uiBySession = new Map<string, UiContext>()
const lastReadBySession = new Map<string, Map<string, number>>()
const UI_MAX_SESSIONS = 500

function finite(n: unknown, d = 0): number {
  return typeof n === "number" && Number.isFinite(n) ? n : d
}

export function setUiContext(sid: string, raw: unknown): UiContext {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const range = r.range && typeof r.range === "object" ? (r.range as Record<string, unknown>) : null
  const ctx: UiContext = {
    surface: r.surface === "timeline" ? "timeline" : "canvas",
    timeline_id: typeof r.timeline_id === "string" && /^tl_[A-Za-z0-9]{6,32}$/.test(r.timeline_id) ? r.timeline_id : null,
    version: Number.isInteger(r.version) ? (r.version as number) : null,
    playhead: Math.max(0, finite(r.playhead)),
    selected_item_ids: Array.isArray(r.selected_item_ids) ? r.selected_item_ids.filter((x): x is string => typeof x === "string").slice(0, 50) : [],
    range: range ? { start: Math.max(0, finite(range.start)), end: Math.max(0, finite(range.end)) } : null,
    at: Date.now(),
  }
  if (!uiBySession.has(sid) && uiBySession.size >= UI_MAX_SESSIONS) uiBySession.delete(uiBySession.keys().next().value as string)
  uiBySession.set(sid, ctx)
  return ctx
}

export function getUiContext(sid: string): UiContext | null {
  return uiBySession.get(sid) ?? null
}

/**
 * 「这段」的指认规则（PRD 14）：选中片段 → 框选区间 → 播放头所在的主轨片段。
 * 返回 agent 应当用人话复述确认的对象。
 */
export function resolveThisSegment(doc: TimelineDoc, ui: UiContext | null): { by: "selection" | "range" | "playhead" | "none"; item_ids: string[]; range?: { start: number; end: number } } {
  if (!ui || ui.timeline_id !== doc.id) return { by: "none", item_ids: [] }
  const exists = new Set(doc.tracks.flatMap((t) => t.items.map((i) => i.id)))
  const sel = ui.selected_item_ids.filter((id) => exists.has(id))
  if (sel.length) return { by: "selection", item_ids: sel }
  if (ui.range && ui.range.end > ui.range.start) {
    const ids = doc.tracks.flatMap((t) => t.items).filter((i) => i.start < ui.range!.end && i.start + i.duration > ui.range!.start).map((i) => i.id)
    return { by: "range", item_ids: ids, range: ui.range }
  }
  const main = doc.tracks.find((t) => t.kind === "main")
  const hit = main?.items.find((i) => ui.playhead >= i.start && ui.playhead < i.start + i.duration)
  return hit ? { by: "playhead", item_ids: [hit.id] } : { by: "none", item_ids: [] }
}

/** 自 agent 上次读取以来，人做过的修改（读后即标记已读）。 */
export async function humanChangesSinceLastRead(owner: string, sid: string, id: string, currentVersion: number): Promise<LogEntry[]> {
  const perSession = lastReadBySession.get(sid) ?? new Map<string, number>()
  lastReadBySession.set(sid, perSession)
  const last = perSession.get(id) ?? currentVersion
  perSession.set(id, currentVersion)
  if (last >= currentVersion) return []
  const log = await getLog(owner, id)
  return log.filter((e) => e.version > last && e.actor === "human")
}
