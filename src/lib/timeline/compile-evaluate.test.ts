import { test } from "node:test"
import assert from "node:assert/strict"
import { applyOps, emptyDoc, type AssetRef, type TimelineDoc, type TimelineOp } from "./core"
import { compile, TimelineCompileError } from "./compile"
import { evaluate, audioGainAt } from "./evaluate"

const vAsset = (id: string): AssetRef => ({ id, kind: "video", source: { type: "upload", path: `uploads/${id}.mp4` }, probe: { duration: 10, has_audio: true } })
const aAsset = (id: string): AssetRef => ({ id, kind: "audio", source: { type: "upload", path: `uploads/${id}.mp3` }, probe: { duration: 60 } })

function sample(): TimelineDoc {
  const ops: TimelineOp[] = [
    { op: "add_asset", asset: vAsset("v1") }, { op: "add_asset", asset: vAsset("v2") }, { op: "add_asset", asset: aAsset("bgm") },
    { op: "add_track", kind: "text" }, { op: "add_track", kind: "overlay" }, { op: "add_track", kind: "effect" },
    { op: "add_item", track_id: "tr1", item: { type: "video", id: "c1", asset_id: "v1", duration: 4, in: 1, speed: 2 } },
    { op: "add_item", track_id: "tr1", item: { type: "video", id: "c2", asset_id: "v2", duration: 4 } },
    { op: "set_transition", item_id: "c1", transition: { type: "dissolve", duration: 1 } },
  ]
  let d = applyOps(emptyDoc({ id: "tl_s", project_id: "p" }), ops).doc
  const tracks = d.tracks.map((t) => `${t.id}:${t.kind}`)
  const textTrack = d.tracks.find((t) => t.kind === "text")!.id
  const audioTrack = d.tracks.find((t) => t.kind === "audio")!.id
  const effectTrack = d.tracks.find((t) => t.kind === "effect")!.id
  d = applyOps(d, [
    { op: "add_item", track_id: textTrack, item: { type: "text", id: "t1", text: "你好", start: 1, duration: 2 } },
    { op: "add_item", track_id: audioTrack, item: { type: "audio", id: "a1", asset_id: "bgm", start: 0, duration: 7, role: "bgm", fade_in: 1, fade_out: 1 } },
    { op: "add_item", track_id: effectTrack, item: { type: "adjust", id: "e1", start: 0, duration: 7, filter: { contrast: 0.2 } } },
  ]).doc
  void tracks
  return d
}

test("evaluate 确定性：同一 (graph,t) 两次逐字节相同", () => {
  const g = compile(sample())
  for (const t of [0, 0.5, 3.2, 3.5, 6.99]) {
    assert.equal(JSON.stringify(evaluate(g, t)), JSON.stringify(evaluate(g, t)))
  }
  // 与采样顺序无关：先采后面再采前面结果不变
  const a = JSON.stringify(evaluate(g, 1))
  evaluate(g, 5)
  assert.equal(JSON.stringify(evaluate(g, 1)), a)
})

test("总时长 = 磁吸后末尾（含转场重叠）", () => {
  assert.equal(compile(sample()).duration, 7)
})

test("z 顺序：文字 > 叠加 > 主轨，效果轨在最上；主轨内后片段在上", () => {
  const f = evaluate(compile(sample()), 1.2)
  const order = f.layers.map((l) => l.item_id)
  assert.deepEqual(order, ["c1", "t1", "e1"])
  const f2 = evaluate(compile(sample()), 3.5)
  assert.deepEqual(f2.layers.map((l) => l.item_id).slice(0, 2), ["c1", "c2"])
})

test("变速：source_time = in + rel × speed", () => {
  const f = evaluate(compile(sample()), 1.5)
  const c1 = f.layers.find((l) => l.item_id === "c1")!
  assert.equal(c1.source_time, 1 + 1.5 * 2)
})

test("叠化转场窗口 [3,4)：入场片段不透明度从 0→1，出场保持 1", () => {
  const g = compile(sample())
  const mid = evaluate(g, 3.5)
  assert.equal(mid.layers.find((l) => l.item_id === "c1")!.opacity, 1)
  assert.equal(mid.layers.find((l) => l.item_id === "c2")!.opacity, 0.5)
  assert.equal(evaluate(g, 3).layers.find((l) => l.item_id === "c2")!.opacity, 0)
  assert.equal(evaluate(g, 4.5).layers.find((l) => l.item_id === "c2")!.opacity, 1)
})

test("fade 转场（过黑）：中点两侧都为 0", () => {
  let d = sample()
  d = applyOps(d, [{ op: "set_transition", item_id: "c1", transition: { type: "fade", duration: 1 } }]).doc
  const mid = evaluate(compile(d), 3.5)
  assert.equal(mid.layers.find((l) => l.item_id === "c1")!.opacity, 0)
  assert.equal(mid.layers.find((l) => l.item_id === "c2")!.opacity, 0)
})

test("关键帧参与 evaluate：x 从 0 线性到 1", () => {
  let d = sample()
  d = applyOps(d, [{ op: "set_keyframes", item_id: "c2", prop: "x", keyframes: [{ t: 0, value: 0, ease: "linear" }, { t: 4, value: 1, ease: "linear" }] }]).doc
  const f = evaluate(compile(d), 5)
  assert.equal(f.layers.find((l) => l.item_id === "c2")!.x, 0.5)
})

test("不支持的效果必须回填 unsupported，且在图层上可见（禁止静默降级）", () => {
  let d = sample()
  d = applyOps(d, [
    { op: "set_props", item_id: "c2", props: { reversed: true, blend: "multiply" } },
    { op: "set_transition", item_id: "c1", transition: { type: "wipeleft", duration: 1 } },
  ]).doc
  const g = compile(d)
  const u = Object.fromEntries(g.unsupported.map((x) => [x.item_id, x.reasons.join("|")]))
  assert.match(u.c2, /倒放/)
  assert.match(u.c2, /混合模式/)
  assert.match(u.c1, /wipeleft/)
  assert.equal(g.transitions[0].supported, false)
  assert.ok(evaluate(g, 5).layers.find((l) => l.item_id === "c2")!.unsupported.length >= 2)
})

test("disabled 片段不渲染也不计入时长", () => {
  let d = sample()
  d = applyOps(d, [{ op: "set_props", item_id: "t1", props: { disabled: true } }]).doc
  assert.ok(!evaluate(compile(d), 1.2).layers.some((l) => l.item_id === "t1"))
})

test("嵌套时间线：展开、时间映射；环被拒", () => {
  const child = applyOps(emptyDoc({ id: "tl_child", project_id: "p" }), [
    { op: "add_asset", asset: vAsset("cv") },
    { op: "add_item", track_id: "tr1", item: { type: "video", id: "k1", asset_id: "cv", duration: 5 } },
  ]).doc
  const parent = applyOps(emptyDoc({ id: "tl_parent", project_id: "p" }), [
    { op: "add_asset", asset: { id: "nest", kind: "timeline", source: { type: "timeline", timeline_id: "tl_child" } } },
    { op: "add_item", track_id: "tr1", item: { type: "timeline", id: "n1", asset_id: "nest", duration: 3, in: 1, speed: 1 } },
  ]).doc
  const g = compile(parent, { resolve: (id) => (id === "tl_child" ? child : null) })
  const f = evaluate(g, 1)
  const n = f.layers[0]
  assert.equal(n.kind, "timeline")
  assert.equal(n.group!.layers[0].item_id, "k1")
  assert.equal(n.group!.layers[0].source_time, 2)

  // 环：child 反过来嵌 parent
  const loopChild = applyOps(child, [
    { op: "add_asset", asset: { id: "back", kind: "timeline", source: { type: "timeline", timeline_id: "tl_parent" } } },
    { op: "add_track", kind: "overlay" },
  ]).doc
  const withBack = applyOps(loopChild, [{ op: "add_item", track_id: loopChild.tracks.find((t) => t.kind === "overlay")!.id, item: { type: "timeline", id: "b1", asset_id: "back", duration: 2, start: 0, in: 0, speed: 1 } }]).doc
  assert.throws(() => compile(parent, { resolve: (id) => (id === "tl_child" ? withBack : id === "tl_parent" ? parent : null) }), (e: unknown) => e instanceof TimelineCompileError && e.code === "nested_cycle")
})

test("缺失的嵌套时间线：标 unsupported 而不是崩溃", () => {
  const parent = applyOps(emptyDoc({ id: "tl_parent", project_id: "p" }), [
    { op: "add_asset", asset: { id: "nest", kind: "timeline", source: { type: "timeline", timeline_id: "tl_gone" } } },
    { op: "add_item", track_id: "tr1", item: { type: "timeline", id: "n1", asset_id: "nest", duration: 3, in: 0, speed: 1 } },
  ]).doc
  const g = compile(parent, { resolve: () => null })
  assert.match(g.unsupported[0].reasons.join(), /嵌套时间线不可用/)
})

test("音频增益：淡入淡出 + 静音轨为 0；视频自带音轨进入 audio 列表", () => {
  const g = compile(sample())
  const bgm = g.audio.find((a) => a.item_id === "a1")!
  assert.equal(audioGainAt(bgm, 0), 0)
  assert.equal(audioGainAt(bgm, 0.5), 0.5)
  assert.equal(audioGainAt(bgm, 3), 1)
  assert.equal(audioGainAt(bgm, 6.5), 0.5)
  assert.equal(audioGainAt(bgm, 7), 0)
  assert.ok(g.audio.some((a) => a.origin === "video" && a.item_id === "c1"))
  const muted = applyOps(sample(), [{ op: "set_track", track_id: sample().tracks.find((t) => t.kind === "audio")!.id, muted: true }]).doc
  assert.equal(audioGainAt(compile(muted).audio.find((a) => a.item_id === "a1")!, 3), 0)
})
