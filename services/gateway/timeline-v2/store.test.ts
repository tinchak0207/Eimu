import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  applyTimelineOps, createTimeline, deleteTimeline, getLog, getTimelineDoc, listTimelines, listVersions,
  restoreVersion, setTimelineEmitter, writeTimelineDoc, diffVersions, ownerHash,
  TimelineConflictError, TimelineNotFoundError, TimelineBadRequestError,
} from "./store.ts"
import { TimelineOpError, cloneDoc, type TimelineOp } from "./core.ts"

let dir = ""
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tlv2-"))
  process.env.WORKSPACE_DIR = dir
})
after(() => rmSync(dir, { recursive: true, force: true }))

const A = ownerHash("sk-key-a")
const B = ownerHash("sk-key-b")
const asset: TimelineOp = { op: "add_asset", asset: { id: "a1", kind: "video", source: { type: "upload", path: "uploads/a1.mp4" }, probe: { duration: 10 } } }
const clip = (id: string, d = 3): TimelineOp => ({ op: "add_item", track_id: "tr1", item: { type: "video", id, asset_id: "a1", duration: d } })

test("create → ops → version 递增，日志逐版可读", async () => {
  const doc = await createTimeline(A, { project_id: "proj1", title: "我的片" })
  assert.equal(doc.version, 1)
  const r1 = await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1"), clip("c2")] }, { actor: "agent", reason: "拼两段" })
  assert.equal(r1.version, 2)
  assert.deepEqual(r1.added.sort(), ["c1", "c2"])
  const r2 = await applyTimelineOps(A, doc.id, { base_version: 2, ops: [{ op: "split_item", item_id: "c1", at: 1 }] }, { actor: "human", reason: "分割" })
  assert.equal(r2.version, 3)
  const log = await getLog(A, doc.id)
  assert.deepEqual(log.map((l) => [l.version, l.actor]), [[1, "agent"], [2, "agent"], [3, "human"]])
  assert.match(log[1].summary, /新增 2/)
  assert.equal((await listVersions(A, doc.id)).length, 3)
})

test("乐观锁：base_version 不符 → 409 并附最新版本与 diff", async () => {
  const doc = await createTimeline(A, { project_id: "proj1" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1")] })
  await assert.rejects(
    () => applyTimelineOps(A, doc.id, { base_version: 1, ops: [clip("c9")] }),
    (e: unknown) => e instanceof TimelineConflictError && e.latest_version === 2 && !!e.diff && e.diff.added.includes("c1"),
  )
  await assert.rejects(() => applyTimelineOps(A, doc.id, { base_version: undefined as unknown as number, ops: [clip("c9")] }), TimelineBadRequestError)
})

test("身份闸：不存在的 timeline_id / 他人的时间线一律拒绝，不会在别处造平行片段", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await assert.rejects(() => applyTimelineOps(A, "tl_doesnotexist1", { base_version: 1, ops: [asset] }), TimelineNotFoundError)
  await assert.rejects(() => applyTimelineOps(B, doc.id, { base_version: 1, ops: [asset] }), TimelineNotFoundError)
  await assert.rejects(() => getTimelineDoc(B, doc.id), TimelineNotFoundError)
  assert.equal((await listTimelines(B)).length, 0)
  await assert.rejects(() => getTimelineDoc(A, "../../etc/passwd"), TimelineBadRequestError)
})

test("op 失败整批不落地、版本不变", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await assert.rejects(() => applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1"), { op: "remove_item", item_id: "ghost" }] }), TimelineOpError)
  const cur = await getTimelineDoc(A, doc.id)
  assert.equal(cur.version, 1)
  assert.deepEqual(Object.keys(cur.assets), [])
})

test("整段写回：算 diff；id 不一致拒绝；schema 不对拒绝", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  const r = await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1")] })
  const next = cloneDoc(r.doc)
  next.tracks[0].items = []
  const w = await writeTimelineDoc(A, doc.id, { base_version: 2, doc: next }, { actor: "agent", reason: "清空重剪" })
  assert.equal(w.version, 3)
  assert.deepEqual(w.diff.removed, ["c1"])
  await assert.rejects(() => writeTimelineDoc(A, doc.id, { base_version: 3, doc: { ...next, id: "tl_other0000001" } }), TimelineBadRequestError)
  await assert.rejects(() => writeTimelineDoc(A, doc.id, { base_version: 3, doc: { ...next, schema: "x" as never } }), TimelineBadRequestError)
})

test("回滚＝新版本（append-only）；diffVersions", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1")] })
  await applyTimelineOps(A, doc.id, { base_version: 2, ops: [{ op: "remove_item", item_id: "c1" }] })
  const rr = await restoreVersion(A, doc.id, { version: 2, base_version: 3 })
  assert.equal(rr.version, 4)
  assert.equal((await getTimelineDoc(A, doc.id)).tracks[0].items.length, 1)
  assert.deepEqual((await diffVersions(A, doc.id, 3, 4)).added, ["c1"])
})

test("保留策略：最近 20 版 + 每 10 版里程碑", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset] })
  for (let v = 2; v < 35; v++) await applyTimelineOps(A, doc.id, { base_version: v, ops: [{ op: "set_title", title: `t${v}` }] })
  const vs = (await listVersions(A, doc.id)).map((x) => x.version)
  assert.ok(vs.includes(35) && vs.includes(16) && vs.includes(30) && vs.includes(20) && vs.includes(10))
  assert.ok(!vs.includes(11) && !vs.includes(15))
})

test("事件：写入后发射 timeline.updated，发射器抛错不挡写入", async () => {
  const events: { sid: string; name: string; data: any }[] = []
  setTimelineEmitter((sid, name, data) => events.push({ sid, name, data }))
  const doc = await createTimeline(A, { project_id: "p" }, { sid: "s1" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1")] }, { sid: "s1", actor: "agent", reason: "x" })
  assert.deepEqual(events.map((e) => e.name), ["timeline.updated", "timeline.updated"])
  assert.equal(events[1].data.version, 2)
  assert.equal(events[1].data.actor, "agent")
  assert.equal(events[1].data.ops.length, 2)
  setTimelineEmitter(() => { throw new Error("boom") })
  const r = await applyTimelineOps(A, doc.id, { base_version: 2, ops: [clip("c2")] }, { sid: "s1" })
  assert.equal(r.version, 3)
  setTimelineEmitter(null)
})

test("并发写：同一时间线串行，同 base 只有一个成功", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset] })
  const results = await Promise.allSettled([1, 2, 3].map((n) => applyTimelineOps(A, doc.id, { base_version: 2, ops: [clip(`x${n}`)] })))
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1)
  assert.equal(results.filter((r) => r.status === "rejected" && r.reason instanceof TimelineConflictError).length, 2)
})

test("删除 + 列表按项目过滤", async () => {
  const d1 = await createTimeline(B, { project_id: "pa" })
  await createTimeline(B, { project_id: "pb" })
  assert.equal((await listTimelines(B, "pa")).length, 1)
  await deleteTimeline(B, d1.id)
  assert.equal((await listTimelines(B)).length, 1)
})

test("按项目列表带上「未分类」：agent 不知道项目 id，建的时间线必须在浏览器按项目查询时可见", async () => {
  const agentMade = await createTimeline(B, { title: "agent 建的" })
  const mine = await createTimeline(B, { project_id: "pa", title: "项目内" })
  await createTimeline(B, { project_id: "pb", title: "别的项目" })
  const ids = (await listTimelines(B, "pa")).map((t) => t.id)
  assert.ok(ids.includes(agentMade.id) && ids.includes(mine.id))
  assert.equal((await listTimelines(B, "pa")).some((t) => t.title === "别的项目"), false)
})

import { getUiContext, humanChangesSinceLastRead, resolveThisSegment, setUiContext } from "./store.ts"

test("「这段」指认：选中片段 > 框选区间 > 播放头所在主轨片段；timeline_id 对不上不指认", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  const r = await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1", 3), clip("c2", 3)] })
  const d = r.doc
  const ui = (patch: object) => setUiContext("s-ui", { surface: "timeline", timeline_id: d.id, playhead: 4, selected_item_ids: [], range: null, ...patch })
  assert.deepEqual(resolveThisSegment(d, ui({ selected_item_ids: ["c1"], range: { start: 3, end: 6 } })), { by: "selection", item_ids: ["c1"] })
  assert.equal(resolveThisSegment(d, ui({ range: { start: 2, end: 4 } })).by, "range")
  assert.deepEqual(resolveThisSegment(d, ui({ range: { start: 2, end: 4 } })).item_ids, ["c1", "c2"])
  assert.deepEqual(resolveThisSegment(d, ui({})), { by: "playhead", item_ids: ["c2"] })
  assert.equal(resolveThisSegment(d, ui({ timeline_id: "tl_other0000001" })).by, "none")
  assert.equal(resolveThisSegment(d, ui({ selected_item_ids: ["ghost"] })).by, "playhead")
  assert.equal(getUiContext("s-ui")?.surface, "timeline")
  // 畸形输入不崩
  setUiContext("s-ui", { playhead: "x", selected_item_ids: [1, "c1"], range: { start: NaN } })
  assert.deepEqual(getUiContext("s-ui")?.selected_item_ids, ["c1"])
})

test("agent 读取后，只回报它上次读取之后人做的修改", async () => {
  const doc = await createTimeline(A, { project_id: "p" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [asset, clip("c1", 3)] }, { actor: "agent" })
  assert.deepEqual(await humanChangesSinceLastRead(A, "s-read", doc.id, 2), [])
  await applyTimelineOps(A, doc.id, { base_version: 2, ops: [{ op: "split_item", item_id: "c1", at: 1 }] }, { actor: "human", reason: "分割" })
  await applyTimelineOps(A, doc.id, { base_version: 3, ops: [clip("c9", 2)] }, { actor: "agent" })
  const ch = await humanChangesSinceLastRead(A, "s-read", doc.id, 4)
  assert.deepEqual(ch.map((e) => e.version), [3])
  assert.deepEqual(await humanChangesSinceLastRead(A, "s-read", doc.id, 4), [])
})

test("会话范围列表：只列本会话建的；别的会话与无出生记录的老时间线不得冒充（西幻成片旁挂「海边 vlog」事故）", async () => {
  const O = ownerHash("sk-key-scope")
  const mine = await createTimeline(O, { title: "本会话" }, { sid: "sess-1" })
  const other = await createTimeline(O, { title: "别的会话" }, { sid: "sess-2" })
  const legacy = await createTimeline(O, { title: "老残留" })
  const ids = (await listTimelines(O, undefined, "sess-1")).map((t) => t.id)
  assert.deepEqual(ids, [mine.id])
  assert.equal(ids.includes(other.id) || ids.includes(legacy.id), false)
  assert.equal((await listTimelines(O, undefined, "sess-none")).length, 0)
  assert.equal((await listTimelines(O)).length, 3) // 不带会话范围＝agent 侧全量视图不变
})
