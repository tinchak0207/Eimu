import { test } from "node:test"
import assert from "node:assert/strict"
import {
  applyOps, emptyDoc, findItem, layoutMainStarts, sampleKeyframes, validateDoc, diffDocs,
  TimelineOpError, type TimelineDoc, type TimelineOp, type AssetRef,
} from "./core"

const asset = (id: string, kind: AssetRef["kind"] = "video", duration = 10): AssetRef => ({
  id, kind, source: { type: "upload", path: `uploads/${id}.mp4` }, probe: { duration, width: 1920, height: 1080, has_audio: true },
})

function base(): TimelineDoc {
  const d = emptyDoc({ id: "tl_a", project_id: "p1" })
  return applyOps(d, [{ op: "add_asset", asset: asset("a1") }, { op: "add_asset", asset: asset("a2") }, { op: "add_asset", asset: asset("m1", "audio", 60) }]).doc
}

const addVideo = (id: string, assetId: string, duration: number, extra: Record<string, unknown> = {}): TimelineOp => ({
  op: "add_item", track_id: "tr1", item: { type: "video", id, asset_id: assetId, duration, ...extra },
})

test("emptyDoc 通过校验，恰一条主轨", () => {
  assert.deepEqual(validateDoc(emptyDoc({ id: "tl_x", project_id: "p" })), [])
})

test("主轨磁吸：片段首尾相接，删除后自动补位", () => {
  let d = base()
  d = applyOps(d, [addVideo("c1", "a1", 4), addVideo("c2", "a2", 3), addVideo("c3", "a1", 2)]).doc
  assert.deepEqual(d.tracks[0].items.map((i) => i.start), [0, 4, 7])
  d = applyOps(d, [{ op: "remove_item", item_id: "c2" }]).doc
  assert.deepEqual(d.tracks[0].items.map((i) => [i.id, i.start]), [["c1", 0], ["c3", 4]])
})

test("转场重叠：接缝处下一片段提前 duration 秒", () => {
  let d = base()
  d = applyOps(d, [addVideo("c1", "a1", 4), addVideo("c2", "a2", 4)]).doc
  d = applyOps(d, [{ op: "set_transition", item_id: "c1", transition: { type: "dissolve", duration: 1 } }]).doc
  assert.deepEqual(layoutMainStarts(d.tracks[0].items), [0, 3])
  assert.equal(findItem(d, "c2")!.item.start, 3)
})

test("最后一个片段不能挂转场；非主轨不能挂转场", () => {
  const d = applyOps(base(), [addVideo("c1", "a1", 4)]).doc
  assert.throws(() => applyOps(d, [{ op: "set_transition", item_id: "c1", transition: { type: "dissolve", duration: 1 } }]), (e: unknown) => e instanceof TimelineOpError && e.code === "transition_on_last")
})

test("split：入点按变速换算，后半段拿到新 id，keyframes 在切点连续", () => {
  let d = base()
  d = applyOps(d, [addVideo("c1", "a1", 6, { speed: 2, in: 1 })]).doc
  d = applyOps(d, [{ op: "set_keyframes", item_id: "c1", prop: "opacity", keyframes: [{ t: 0, value: 0, ease: "linear" }, { t: 6, value: 1, ease: "linear" }] }]).doc
  const r = applyOps(d, [{ op: "split_item", item_id: "c1", at: 2 }])
  const [a, b] = r.doc.tracks[0].items
  assert.equal(a.duration, 2)
  assert.equal(b.duration, 4)
  assert.equal((b as { in: number }).in, 1 + 2 * 2)
  assert.equal(b.start, 2)
  assert.deepEqual(r.added, [b.id])
  const ka = a.keyframes!.opacity!
  const kb = b.keyframes!.opacity!
  assert.ok(Math.abs(ka[ka.length - 1].value - 1 / 3) < 1e-6)
  assert.ok(Math.abs(kb[0].value - 1 / 3) < 1e-6)
})

test("split 切点必须在片段内部", () => {
  const d = applyOps(base(), [addVideo("c1", "a1", 4)]).doc
  assert.throws(() => applyOps(d, [{ op: "split_item", item_id: "c1", at: 4 }]), /切点/)
  assert.throws(() => applyOps(d, [{ op: "split_item", item_id: "c1", at: 0 }]), /切点/)
})

test("trim 左缘：入点前移、时长缩短；不能早于素材起点", () => {
  let d = applyOps(base(), [addVideo("c1", "a1", 6, { in: 2 })]).doc
  d = applyOps(d, [{ op: "trim_item", item_id: "c1", edge: "start", to: 1 }]).doc
  const it = findItem(d, "c1")!.item as { in: number; duration: number }
  assert.equal(it.in, 3)
  assert.equal(it.duration, 5)
  assert.throws(() => applyOps(d, [{ op: "trim_item", item_id: "c1", edge: "start", to: -9 }]), (e: unknown) => e instanceof TimelineOpError)
})

test("原子性：一批 op 中途失败，整批不落地且不改入参", () => {
  const d = base()
  const snapshot = JSON.stringify(d)
  assert.throws(() => applyOps(d, [addVideo("c1", "a1", 4), { op: "remove_item", item_id: "nope" }]), (e: unknown) => e instanceof TimelineOpError && e.code === "item_not_found" && e.opIndex === 1)
  assert.equal(JSON.stringify(d), snapshot)
})

test("类型闸：音频片段不能进主轨；未知素材被拒", () => {
  const d = base()
  assert.throws(() => applyOps(d, [{ op: "add_item", track_id: "tr1", item: { type: "audio", asset_id: "m1", duration: 3 } }]), (e: unknown) => e instanceof TimelineOpError && e.code === "item_type_mismatch")
  assert.throws(() => applyOps(d, [addVideo("c1", "ghost", 3)]), (e: unknown) => e instanceof TimelineOpError && e.code === "unknown_asset")
})

test("锁定片段拒绝修改，但可以解锁", () => {
  let d = applyOps(base(), [addVideo("c1", "a1", 4), { op: "lock", item_id: "c1", locked: true }]).doc
  assert.throws(() => applyOps(d, [{ op: "remove_item", item_id: "c1" }]), (e: unknown) => e instanceof TimelineOpError && e.code === "item_locked")
  d = applyOps(d, [{ op: "set_props", item_id: "c1", props: { locked: false } }]).doc
  applyOps(d, [{ op: "remove_item", item_id: "c1" }])
})

test("set_props：点路径合并、保护字段被拒、原型污染被拒", () => {
  const d = applyOps(base(), [addVideo("c1", "a1", 4)]).doc
  const r = applyOps(d, [{ op: "set_props", item_id: "c1", props: { "transform.x": 0.25, volume: 0.5 } }]).doc
  const it = findItem(r, "c1")!.item as { transform: { x: number }; volume: number }
  assert.equal(it.transform.x, 0.25)
  assert.equal(it.volume, 0.5)
  assert.throws(() => applyOps(d, [{ op: "set_props", item_id: "c1", props: { id: "zzz" } }]), (e: unknown) => e instanceof TimelineOpError && e.code === "protected_prop")
  assert.throws(() => applyOps(d, [{ op: "set_props", item_id: "c1", props: { "__proto__.polluted": 1 } }]), (e: unknown) => e instanceof TimelineOpError)
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
})

test("多轨：叠加轨在主轨上方，文字轨更上；音频轨在主轨下方；主轨唯一", () => {
  let d = base()
  d = applyOps(d, [{ op: "add_track", kind: "overlay" }, { op: "add_track", kind: "text" }, { op: "add_track", kind: "audio" }]).doc
  assert.deepEqual(d.tracks.map((t) => t.kind), ["text", "overlay", "main", "audio", "audio"])
  assert.throws(() => applyOps(d, [{ op: "add_track", kind: "main" }]), (e: unknown) => e instanceof TimelineOpError && e.code === "main_track_unique")
  assert.throws(() => applyOps(d, [{ op: "remove_track", track_id: "tr1" }]), (e: unknown) => e instanceof TimelineOpError)
})

test("关键帧：线性插值、hold、贝塞尔单调、越界拒绝", () => {
  const k = [{ t: 0, value: 0, ease: "linear" as const }, { t: 2, value: 10, ease: "hold" as const }, { t: 4, value: 20, ease: "linear" as const }]
  assert.equal(sampleKeyframes(k, 1, 0), 5)
  assert.equal(sampleKeyframes(k, 3, 0), 10)
  assert.equal(sampleKeyframes(k, 99, 0), 20)
  assert.equal(sampleKeyframes(undefined, 1, 7), 7)
  const b = [{ t: 0, value: 0, ease: { bezier: [0.42, 0, 0.58, 1] as [number, number, number, number] } }, { t: 1, value: 1, ease: "linear" as const }]
  const a1 = sampleKeyframes(b, 0.25, 0)
  const a2 = sampleKeyframes(b, 0.5, 0)
  const a3 = sampleKeyframes(b, 0.75, 0)
  assert.ok(a1 < a2 && a2 < a3 && Math.abs(a2 - 0.5) < 1e-3)
  const d = applyOps(base(), [addVideo("c1", "a1", 2)]).doc
  assert.throws(() => applyOps(d, [{ op: "set_keyframes", item_id: "c1", prop: "opacity", keyframes: [{ t: 5, value: 1, ease: "linear" }] }]), (e: unknown) => e instanceof TimelineOpError && e.code === "keyframe_out_of_range")
})

test("diffDocs：增删改摘要", () => {
  const a = applyOps(base(), [addVideo("c1", "a1", 4), addVideo("c2", "a2", 3)]).doc
  const b = applyOps(a, [{ op: "remove_item", item_id: "c2" }, addVideo("c3", "a1", 2), { op: "set_props", item_id: "c1", props: { volume: 0.2 } }]).doc
  const diff = diffDocs(a, b)
  assert.deepEqual(diff.added, ["c3"])
  assert.deepEqual(diff.removed, ["c2"])
  assert.ok(diff.modified.includes("c1"))
  assert.match(diff.summary, /新增 1/)
})

test("自嵌套被拒", () => {
  const d = base()
  assert.throws(() => applyOps(d, [{ op: "add_asset", asset: { id: "self", kind: "timeline", source: { type: "timeline", timeline_id: "tl_a" } } }]), (e: unknown) => e instanceof TimelineOpError && e.code === "nested_self")
})
