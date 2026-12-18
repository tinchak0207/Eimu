/**
 * /agent/v1/timelines/* 端点族（timeline-v2）。
 * 鉴权与旧 /agent/v1/timeline 同款：Bearer 闸门之后，session_id（query）经 resolveSession，
 * 查不到再回溯子代理父会话（09-27 身份缝），apiKey 严格比对不放松。
 * 时间线归属 = ownerHash(apiKey)；所有写操作必须带 timeline_id + base_version。
 */
import { jsonError } from "../gw-lib.ts"
import { issueMediaTicket, MEDIA_TICKET_TTL_MS } from "./media.ts"
import { resolveSession } from "../sessions-core.ts"
import { subagentParentState } from "../subagent.ts"
import {
  TimelineBadRequestError,
  TimelineConflictError,
  TimelineNotFoundError,
  applyTimelineOps,
  createTimeline,
  deleteTimeline,
  diffVersions,
  emitWorkspaceFocus,
  getLog,
  getTimelineDoc,
  getUiContext,
  getVersionDoc,
  humanChangesSinceLastRead,
  listTimelines,
  resolveThisSegment,
  setUiContext,
  listVersions,
  ownerHash,
  restoreVersion,
  writeTimelineDoc,
  type Actor,
} from "./store.ts"
import { withUnsupported } from "./compile.ts"
import { TimelineOpError, docDuration, type TimelineDoc, type TimelineOp, type AspectName } from "./core.ts"

const r3 = (n: number) => Math.round(n * 1000) / 1000

function actorOf(v: unknown): Actor {
  return v === "human" ? "human" : "agent"
}

export function timelineErrorResponse(e: unknown): Response {
  if (e instanceof TimelineConflictError) {
    return Response.json(
      { error: { message: e.message, type: "conflict", code: "timeline_conflict" }, latest_version: e.latest_version, diff: e.diff },
      { status: 409 },
    )
  }
  if (e instanceof TimelineOpError) {
    return Response.json(
      { error: { message: e.message, type: "bad_request", code: "timeline_invalid_op" }, op_code: e.code, op_index: e.opIndex },
      { status: 400 },
    )
  }
  if (e instanceof TimelineNotFoundError) return jsonError(404, e.message, "not_found", "timeline_not_found")
  if (e instanceof TimelineBadRequestError) return jsonError(400, e.message, "bad_request", "timeline_bad_request")
  return jsonError(500, e instanceof Error ? e.message : String(e), "server_error", "timeline_error")
}

function view(doc: TimelineDoc) {
  // 回填每个片段的 unsupported：预览引擎渲染不了的效果，agent 与 UI 都要如实看到
  return { ...withUnsupported(doc), total_duration_sec: r3(docDuration(doc)) }
}

export async function handleTimelinesV2Routes(key: string, req: Request, pathname: string): Promise<Response> {
  const url = new URL(req.url)
  const sidIn = url.searchParams.get("session_id") || ""
  if (!sidIn) return jsonError(400, "session_id (query) is required", "bad_request", "bad_request")
  const st = resolveSession(sidIn) ?? subagentParentState(sidIn)
  if (!st || st.apiKey !== key) return jsonError(404, "session not found", "not_found", "not_found")
  const sid: string = st.sessionId
  const owner = ownerHash(key)
  const ctx = (actor: Actor, reason: unknown) => ({ sid, actor, reason: typeof reason === "string" ? reason.slice(0, 500) : "" })
  const tid = url.searchParams.get("timeline_id") || ""

  try {
    if (req.method === "GET" && pathname === "/agent/v1/timelines") {
      return Response.json({ timelines: await listTimelines(owner, url.searchParams.get("project_id") || undefined, url.searchParams.get("scope") === "session" ? sid : undefined) })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/create") {
      const b = (await req.json().catch(() => ({}))) as { project_id?: string; title?: string; aspect?: AspectName; fps?: number; actor?: string }
      const doc = await createTimeline(owner, { project_id: b.project_id, title: b.title, aspect: b.aspect, fps: b.fps }, ctx(actorOf(b.actor), "create"))
      return Response.json(view(doc))
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/media-ticket") {
      return Response.json({ ticket: issueMediaTicket(owner), expires_in_ms: MEDIA_TICKET_TTL_MS })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/focus") {
      const b = (await req.json().catch(() => null)) as { surface?: string; timeline_id?: string } | null
      if (!b || (b.surface !== "canvas" && b.surface !== "timeline")) return jsonError(400, "surface must be canvas|timeline", "bad_request", "bad_request")
      if (b.timeline_id) await getTimelineDoc(owner, b.timeline_id) // 不存在的 id 在这里被拒，不往前端发幽灵焦点
      emitWorkspaceFocus(sid, { surface: b.surface, ...(b.timeline_id ? { timeline_id: b.timeline_id } : {}) })
      return Response.json({ ok: true, surface: b.surface, note: "已发出切换请求；用户正在操作时会延后，另一侧会出现数字角标。" })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/ui-context") {
      const b = await req.json().catch(() => null)
      setUiContext(sid, b)
      return Response.json({ ok: true })
    }
    if (!tid) return jsonError(400, "timeline_id (query) is required", "bad_request", "bad_request")

    if (req.method === "GET" && pathname === "/agent/v1/timelines/get") {
      const v = url.searchParams.get("version")
      if (v) return Response.json(view(await getVersionDoc(owner, tid, Number(v))))
      const doc = await getTimelineDoc(owner, tid)
      // agent 读取＝带上「人在看哪」与「人在你上次读之后改了什么」（PRD 6.6）。
      const ui = getUiContext(sid)
      const since = url.searchParams.get("agent") === "1" ? await humanChangesSinceLastRead(owner, sid, tid, doc.version) : []
      return Response.json({
        ...view(doc),
        ui: ui && ui.timeline_id === tid ? { surface: ui.surface, playhead: ui.playhead, selected_item_ids: ui.selected_item_ids, range: ui.range, looking_at: resolveThisSegment(doc, ui) } : null,
        human_changes_since_last_read: since.map((e) => ({ version: e.version, summary: e.summary, reason: e.reason, added: e.added, removed: e.removed, modified: e.modified })),
      })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/ops") {
      const b = (await req.json().catch(() => null)) as { base_version?: number; ops?: TimelineOp[]; reason?: string; actor?: string } | null
      if (!b || !Array.isArray(b.ops)) return jsonError(400, "body.ops must be an array", "bad_request", "bad_request")
      const res = await applyTimelineOps(owner, tid, { base_version: b.base_version as number, ops: b.ops }, ctx(actorOf(b.actor), b.reason))
      return Response.json({ version: res.version, diff: res.diff, added: res.added, removed: res.removed, modified: res.modified, total_duration_sec: r3(docDuration(res.doc)), doc: view(res.doc) })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/write") {
      const b = (await req.json().catch(() => null)) as { base_version?: number; doc?: TimelineDoc; reason?: string; actor?: string } | null
      if (!b || !b.doc) return jsonError(400, "body.doc is required", "bad_request", "bad_request")
      const res = await writeTimelineDoc(owner, tid, { base_version: b.base_version as number, doc: b.doc }, ctx(actorOf(b.actor), b.reason))
      return Response.json({ version: res.version, diff: res.diff, total_duration_sec: r3(docDuration(res.doc)), doc: view(res.doc) })
    }
    if (req.method === "GET" && pathname === "/agent/v1/timelines/history") {
      return Response.json({ versions: await listVersions(owner, tid), log: (await getLog(owner, tid)).slice(-100) })
    }
    if (req.method === "GET" && pathname === "/agent/v1/timelines/diff") {
      const a = Number(url.searchParams.get("a"))
      const b = Number(url.searchParams.get("b"))
      if (!Number.isInteger(a) || !Number.isInteger(b)) return jsonError(400, "a and b (query) must be integers", "bad_request", "bad_request")
      return Response.json({ a, b, diff: await diffVersions(owner, tid, a, b) })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/restore") {
      const b = (await req.json().catch(() => null)) as { version?: number; base_version?: number; actor?: string } | null
      if (!b || !Number.isInteger(b.version)) return jsonError(400, "body.version must be an integer", "bad_request", "bad_request")
      const res = await restoreVersion(owner, tid, { version: b.version as number, base_version: b.base_version as number }, ctx(actorOf(b.actor), ""))
      return Response.json({ version: res.version, restored_from: b.version, diff: res.diff, doc: view(res.doc) })
    }
    if (req.method === "POST" && pathname === "/agent/v1/timelines/delete") {
      await deleteTimeline(owner, tid)
      return Response.json({ ok: true })
    }
    return jsonError(404, "unknown timelines route", "not_found", "not_found")
  } catch (e) {
    return timelineErrorResponse(e)
  }
}
