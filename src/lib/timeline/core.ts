/**
 * TimelineDoc v2 —— 时间轴 DSL 的唯一真源（schema + 校验 + op 归约 + 关键帧采样）。
 *
 * ⚠️ 本文件在两处逐字节一致：
 *   - src/lib/timeline/core.ts（前端引擎 compile/evaluate 的依赖）
 *   - services/gateway/timeline-v2/core.ts（网关权威存储/校验）
 * 一致性由 src/lib/timeline/core-parity.test.ts 锁死；改一处必须同步另一处。
 * 本文件禁止 import 任何相对路径（两处解析规则不同），保持零依赖纯函数。
 */

export const TIMELINE_SCHEMA = "eimu.timeline/v2" as const

// ── 类型 ─────────────────────────────────────────────────────────────────────

export type AspectName = "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "21:9"
export type BlendMode = "normal" | "multiply" | "screen" | "overlay" | "add"
export type Ease = "linear" | "hold" | { bezier: [number, number, number, number] }

export interface Keyframe {
  /** 相对片段起点的秒 */
  t: number
  value: number
  ease: Ease
}

export type AnimatableProp =
  | "x" | "y" | "scale" | "scale_x" | "scale_y" | "rotation" | "opacity" | "volume"
  | "crop" | "brightness" | "contrast" | "saturation" | "temperature" | "blur" | "mask_feather"
  | `prop.${string}`

export interface Transform {
  x: number
  y: number
  scale: number
  scale_x?: number
  scale_y?: number
  rotation: number
  opacity: number
  anchor_x?: number
  anchor_y?: number
}

export interface Crop { left: number; top: number; right: number; bottom: number }
export interface Mask { shape: "rect" | "ellipse"; x: number; y: number; w: number; h: number; feather?: number; invert?: boolean }
export interface Filter {
  brightness?: number
  contrast?: number
  saturation?: number
  temperature?: number
  blur?: number
  lut?: string
}
export interface TextStyle {
  font?: string
  size: number
  color: string
  weight?: number
  align?: "left" | "center" | "right"
  stroke?: { color: string; width: number }
  shadow?: { color: string; blur: number; x: number; y: number }
  background?: string
  line_height?: number
}
export type TextAnim = { type: string; duration: number }
export interface HtmlComponent { html: string; css?: string; script?: string }
export interface Transition { type: string; duration: number; ease?: Ease }

export interface AssetRef {
  id: string
  kind: "video" | "image" | "audio" | "font" | "timeline"
  source:
    | { type: "library"; library_id: string }
    | { type: "upload"; path: string }
    | { type: "generation"; task_id: string; url: string }
    | { type: "timeline"; timeline_id: string }
  probe?: { duration: number; width?: number; height?: number; has_audio?: boolean; fps?: number }
  name?: string
}

export type TrackKind = "effect" | "text" | "overlay" | "main" | "audio" | "caption"

export interface ItemBase {
  id: string
  /** 秒。主轨由磁吸推导，存储值仅作缓存 */
  start: number
  duration: number
  locked?: boolean
  disabled?: boolean
  group_id?: string
  keyframes?: Partial<Record<AnimatableProp, Keyframe[]>>
  /** 主轨接缝转场：本片段与下一片段之间 */
  transition_out?: Transition
  meta?: { scene_id?: string; shot_size?: string; emotion?: string; note?: string; cost_coins?: number }
  /** 编译器回填：当前引擎不支持的效果，必须可见 */
  unsupported?: string[]
}

export type Item =
  | (ItemBase & {
      type: "video"; asset_id: string; in: number; speed: number; speed_curve?: string; reversed?: boolean
      volume: number; fade_in?: number; fade_out?: number; transform: Transform; crop?: Crop
      flip_h?: boolean; flip_v?: boolean; blend?: BlendMode; mask?: Mask; filter?: Filter
    })
  | (ItemBase & {
      type: "image"; asset_id: string; transform: Transform; crop?: Crop; blend?: BlendMode; mask?: Mask
      filter?: Filter; motion?: "none" | "ken_burns"; fade_in?: number; fade_out?: number
    })
  | (ItemBase & {
      type: "audio"; asset_id: string; in: number; speed: number; volume: number; fade_in?: number
      fade_out?: number; loop?: boolean; role: "bgm" | "sfx" | "voice"; duck_under?: string[]
    })
  | (ItemBase & {
      type: "text"; text: string; style: TextStyle; transform: Transform
      anim_in?: TextAnim; anim_out?: TextAnim; anim_loop?: TextAnim
    })
  | (ItemBase & { type: "caption"; text: string; style_ref?: string })
  | (ItemBase & {
      type: "shape"; shape: "rect" | "ellipse" | "line" | "path"; path?: string; fill?: string
      stroke?: { color: string; width: number }; radius?: number; width?: number; height?: number; transform: Transform
    })
  | (ItemBase & { type: "html"; component: HtmlComponent; props: Record<string, unknown>; transform: Transform })
  | (ItemBase & { type: "adjust"; filter: Filter; lut_asset_id?: string })
  | (ItemBase & { type: "timeline"; asset_id: string; in: number; speed: number; transform: Transform })

export type ItemType = Item["type"]

export interface Track {
  id: string
  kind: TrackKind
  muted?: boolean
  hidden?: boolean
  locked?: boolean
  items: Item[]
}

export interface Marker { id: string; t: number; label?: string }

export interface TimelineDoc {
  schema: typeof TIMELINE_SCHEMA
  id: string
  project_id: string
  title: string
  version: number
  canvas: { width: number; height: number; fps: number; aspect: AspectName; background: string }
  assets: Record<string, AssetRef>
  /** 自上而下的显示顺序（上层轨在前） */
  tracks: Track[]
  markers: Marker[]
  updated_at: string
}

// ── 常量 / 小工具 ───────────────────────────────────────────────────────────

export const ASPECT_SIZES: Record<AspectName, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:3": { width: 1440, height: 1080 },
  "3:4": { width: 1080, height: 1440 },
  "21:9": { width: 2520, height: 1080 },
}

/** 轨道类型允许放的片段类型（剪映式：主轨加分类附属轨） */
export const TRACK_ACCEPTS: Record<TrackKind, ItemType[]> = {
  effect: ["adjust"],
  text: ["text", "html"],
  overlay: ["video", "image", "shape", "html", "timeline"],
  main: ["video", "image", "timeline"],
  audio: ["audio"],
  caption: ["caption"],
}

export const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }

const EPS = 1e-6
const MIN_DURATION = 0.04

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

export class TimelineOpError extends Error {
  code: string
  opIndex: number | null
  constructor(code: string, message: string, opIndex: number | null = null) {
    super(message)
    this.name = "TimelineOpError"
    this.code = code
    this.opIndex = opIndex
  }
}

export function emptyDoc(args: {
  id: string
  project_id: string
  title?: string
  aspect?: AspectName
  fps?: number
  now?: string
}): TimelineDoc {
  const aspect = args.aspect ?? "16:9"
  const { width, height } = ASPECT_SIZES[aspect]
  return {
    schema: TIMELINE_SCHEMA,
    id: args.id,
    project_id: args.project_id,
    title: args.title ?? "未命名时间线",
    version: 1,
    canvas: { width, height, fps: args.fps ?? 30, aspect, background: "#000000" },
    assets: {},
    tracks: [
      { id: "tr1", kind: "main", items: [] },
      { id: "tr2", kind: "audio", items: [] },
    ],
    markers: [],
    updated_at: args.now ?? new Date(0).toISOString(),
  }
}

export function cloneDoc<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

export function findItem(doc: TimelineDoc, itemId: string): { track: Track; index: number; item: Item } | null {
  for (const track of doc.tracks) {
    const index = track.items.findIndex((it) => it.id === itemId)
    if (index >= 0) return { track, index, item: track.items[index] }
  }
  return null
}

function nextNumericId(prefix: string, used: Iterable<string>): string {
  let max = 0
  for (const id of used) {
    if (id.startsWith(prefix)) {
      const n = Number(id.slice(prefix.length))
      if (Number.isInteger(n) && n > max) max = n
    }
  }
  return `${prefix}${max + 1}`
}

function allIds(doc: TimelineDoc): { items: string[]; tracks: string[]; markers: string[] } {
  return {
    items: doc.tracks.flatMap((t) => t.items.map((i) => i.id)),
    tracks: doc.tracks.map((t) => t.id),
    markers: doc.markers.map((m) => m.id),
  }
}

// ── 主轨磁吸布局（compile 与 op 共用，保证存储缓存值与推导值一致） ───────────

/**
 * 主轨片段首尾相接；转场挂在接缝上，转场时长 = 与下一片段的重叠。
 * 返回每个片段的绝对 start（秒）。
 */
export function layoutMainStarts(items: Item[]): number[] {
  const starts: number[] = []
  let cursor = 0
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    const start = i === 0 ? 0 : cursor
    starts.push(round3(start))
    const end = start + it.duration
    const tr = it.transition_out
    const next = items[i + 1]
    const overlap = next && tr ? Math.min(Math.max(0, tr.duration), it.duration * 0.5, next.duration * 0.5) : 0
    cursor = end - overlap
  }
  return starts
}

export function relayoutMain(track: Track): void {
  if (track.kind !== "main") return
  const starts = layoutMainStarts(track.items)
  track.items.forEach((it, i) => {
    it.start = starts[i]
  })
}

export function itemEnd(it: Item): number {
  return round3(it.start + it.duration)
}

export function docDuration(doc: TimelineDoc): number {
  let end = 0
  for (const t of doc.tracks) for (const it of t.items) if (!it.disabled) end = Math.max(end, it.start + it.duration)
  return round3(end)
}

// ── 关键帧采样 ──────────────────────────────────────────────────────────────

function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  // 牛顿迭代求 t 使 bx(t)=x，再取 by(t)
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t
  const by = (t: number) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t
  let lo = 0
  let hi = 1
  let t = x
  for (let i = 0; i < 24; i++) {
    const v = bx(t)
    if (Math.abs(v - x) < 1e-7) break
    if (v < x) lo = t
    else hi = t
    t = (lo + hi) / 2
  }
  return by(t)
}

export function applyEase(ease: Ease, p: number): number {
  if (ease === "linear") return p
  if (ease === "hold") return 0
  const [a, b, c, d] = ease.bezier
  return cubicBezier(a, b, c, d, p)
}

/** 在相对时间 t 采样一条关键帧曲线；无关键帧返回 base。 */
export function sampleKeyframes(kfs: Keyframe[] | undefined, t: number, base: number): number {
  if (!kfs || kfs.length === 0) return base
  const sorted = kfs
  if (t <= sorted[0].t) return sorted[0].value
  const last = sorted[sorted.length - 1]
  if (t >= last.t) return last.value
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (t >= a.t && t < b.t) {
      const span = b.t - a.t
      if (span <= EPS) return b.value
      const p = applyEase(a.ease, (t - a.t) / span)
      return a.value + (b.value - a.value) * p
    }
  }
  return last.value
}

// ── 校验 ────────────────────────────────────────────────────────────────────

export interface ValidationIssue { path: string; code: string; message: string }

export function validateDoc(doc: TimelineDoc): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const push = (path: string, code: string, message: string) => issues.push({ path, code, message })
  if (doc.schema !== TIMELINE_SCHEMA) push("schema", "bad_schema", `schema 必须是 ${TIMELINE_SCHEMA}`)
  if (!doc.id) push("id", "missing_id", "缺少 id")
  const mains = doc.tracks.filter((t) => t.kind === "main")
  if (mains.length !== 1) push("tracks", "main_track_count", `必须恰有 1 条主轨，当前 ${mains.length} 条`)
  const trackIds = new Set<string>()
  const itemIds = new Set<string>()
  for (const track of doc.tracks) {
    if (trackIds.has(track.id)) push(`tracks.${track.id}`, "dup_track_id", `轨道 id 重复：${track.id}`)
    trackIds.add(track.id)
    for (const it of track.items) {
      const p = `tracks.${track.id}.items.${it.id}`
      if (itemIds.has(it.id)) push(p, "dup_item_id", `片段 id 重复：${it.id}`)
      itemIds.add(it.id)
      if (!TRACK_ACCEPTS[track.kind].includes(it.type)) push(p, "item_type_mismatch", `${track.kind} 轨不接受 ${it.type} 片段`)
      if (!(it.duration >= MIN_DURATION)) push(p, "bad_duration", `时长必须 ≥ ${MIN_DURATION}s：${it.duration}`)
      if (!(it.start >= 0)) push(p, "bad_start", `起点必须 ≥ 0：${it.start}`)
      if ("asset_id" in it && it.asset_id && !doc.assets[it.asset_id]) push(p, "unknown_asset", `素材不存在：${it.asset_id}`)
      if (it.type === "timeline") {
        const a = doc.assets[it.asset_id]
        if (a && a.kind !== "timeline") push(p, "nested_asset_kind", `嵌套片段必须引用 kind=timeline 的素材：${it.asset_id}`)
      }
      if (it.keyframes) {
        for (const [prop, kfs] of Object.entries(it.keyframes)) {
          if (!kfs) continue
          for (let i = 1; i < kfs.length; i++) {
            if (!(kfs[i].t > kfs[i - 1].t)) push(`${p}.keyframes.${prop}`, "keyframe_order", "关键帧 t 必须严格递增")
          }
        }
      }
    }
    if (track.kind !== "main") {
      const sorted = [...track.items].sort((a, b) => a.start - b.start)
      // 同一非主轨内同类片段不得重叠（叠加视频允许在独立轨上；同轨重叠视为错误）
      if (track.kind === "text" || track.kind === "caption" || track.kind === "effect") continue
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].start < sorted[i - 1].start + sorted[i - 1].duration - EPS && track.kind !== "audio") {
          push(`tracks.${track.id}`, "overlap", `同轨片段重叠：${sorted[i - 1].id} 与 ${sorted[i].id}`)
        }
      }
    }
  }
  return issues
}

// ── Op ──────────────────────────────────────────────────────────────────────

export type ItemInput = { type: ItemType; id?: string; start?: number; duration: number } & Record<string, unknown>

export type TimelineOp =
  | { op: "add_item"; track_id: string; item: ItemInput; index?: number }
  | { op: "remove_item"; item_id: string }
  | { op: "move_item"; item_id: string; to_track_id?: string; start?: number; index?: number }
  | { op: "trim_item"; item_id: string; edge: "start" | "end"; to: number }
  | { op: "split_item"; item_id: string; at: number; new_id?: string }
  | { op: "set_props"; item_id: string; props: Record<string, unknown> }
  | { op: "set_keyframes"; item_id: string; prop: AnimatableProp; keyframes: Keyframe[] | null }
  | { op: "set_transition"; item_id: string; transition: Transition | null }
  | { op: "add_track"; kind: TrackKind; id?: string; index?: number }
  | { op: "remove_track"; track_id: string }
  | { op: "reorder_track"; track_id: string; index: number }
  | { op: "set_track"; track_id: string; muted?: boolean; hidden?: boolean; locked?: boolean }
  | { op: "set_canvas"; width?: number; height?: number; fps?: number; aspect?: AspectName; background?: string }
  | { op: "set_title"; title: string }
  | { op: "add_asset"; asset: AssetRef }
  | { op: "add_marker"; t: number; label?: string; id?: string }
  | { op: "remove_marker"; id: string }
  | { op: "lock"; item_id: string; locked: boolean }
  | { op: "group"; item_ids: string[]; group_id?: string }

export const OP_NAMES = [
  "add_item", "remove_item", "move_item", "trim_item", "split_item", "set_props", "set_keyframes",
  "set_transition", "add_track", "remove_track", "reorder_track", "set_track", "set_canvas", "set_title",
  "add_asset", "add_marker", "remove_marker", "lock", "group",
] as const

export interface ApplyResult {
  doc: TimelineDoc
  added: string[]
  removed: string[]
  modified: string[]
}

function num(v: unknown, name: string, i: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new TimelineOpError("bad_arg", `${name} 必须是有限数字`, i)
  return v
}

function mustItem(doc: TimelineDoc, id: string, i: number) {
  const f = findItem(doc, id)
  if (!f) throw new TimelineOpError("item_not_found", `片段不存在：${id}`, i)
  return f
}

function mustTrack(doc: TimelineDoc, id: string, i: number): Track {
  const t = doc.tracks.find((x) => x.id === id)
  if (!t) throw new TimelineOpError("track_not_found", `轨道不存在：${id}`, i)
  return t
}

function assertEditable(track: Track, item: Item, i: number): void {
  if (item.locked) throw new TimelineOpError("item_locked", `片段已锁定：${item.id}`, i)
  if (track.locked) throw new TimelineOpError("track_locked", `轨道已锁定：${track.id}`, i)
}

function defaultsFor(type: ItemType): Record<string, unknown> {
  switch (type) {
    case "video": return { in: 0, speed: 1, volume: 1, transform: { ...DEFAULT_TRANSFORM } }
    case "image": return { transform: { ...DEFAULT_TRANSFORM } }
    case "audio": return { in: 0, speed: 1, volume: 1, role: "bgm" }
    case "text": return { text: "", style: { size: 64, color: "#ffffff", align: "center" }, transform: { ...DEFAULT_TRANSFORM } }
    case "caption": return { text: "" }
    case "shape": return { shape: "rect", transform: { ...DEFAULT_TRANSFORM } }
    case "html": return { props: {}, transform: { ...DEFAULT_TRANSFORM } }
    case "adjust": return { filter: {} }
    case "timeline": return { in: 0, speed: 1, transform: { ...DEFAULT_TRANSFORM } }
  }
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".")
  let cur = target
  for (let k = 0; k < parts.length - 1; k++) {
    const key = parts[k]
    if (key === "__proto__" || key === "constructor" || key === "prototype") throw new TimelineOpError("bad_arg", `非法属性路径：${path}`)
    const next = cur[key]
    if (typeof next !== "object" || next === null) cur[key] = {}
    cur = cur[key] as Record<string, unknown>
  }
  const last = parts[parts.length - 1]
  if (last === "__proto__" || last === "constructor" || last === "prototype") throw new TimelineOpError("bad_arg", `非法属性路径：${path}`)
  cur[last] = value
}

const PROTECTED_PROPS = new Set(["id", "type", "keyframes", "unsupported", "transition_out"])

/**
 * 原子应用一批 op：任何一条失败，整批不落地（抛 TimelineOpError，附 opIndex）。
 * 纯函数：不修改入参 doc。
 */
export function applyOps(input: TimelineDoc, ops: TimelineOp[]): ApplyResult {
  const doc = cloneDoc(input)
  const added = new Set<string>()
  const removed = new Set<string>()
  const modified = new Set<string>()
  const touch = (id: string) => {
    if (!added.has(id)) modified.add(id)
  }

  ops.forEach((op, i) => {
    switch (op.op) {
      case "add_item": {
        const track = mustTrack(doc, op.track_id, i)
        if (track.locked) throw new TimelineOpError("track_locked", `轨道已锁定：${track.id}`, i)
        const raw = op.item
        if (!raw || typeof raw !== "object" || !raw.type) throw new TimelineOpError("bad_arg", "item.type 必填", i)
        if (!TRACK_ACCEPTS[track.kind].includes(raw.type)) {
          throw new TimelineOpError("item_type_mismatch", `${track.kind} 轨不接受 ${raw.type} 片段`, i)
        }
        const duration = num(raw.duration, "item.duration", i)
        if (duration < MIN_DURATION) throw new TimelineOpError("bad_duration", `时长必须 ≥ ${MIN_DURATION}s`, i)
        const used = new Set(allIds(doc).items)
        const id = typeof raw.id === "string" && raw.id ? raw.id : nextNumericId("i", used)
        if (used.has(id)) throw new TimelineOpError("dup_item_id", `片段 id 已存在：${id}`, i)
        const item = { ...defaultsFor(raw.type), ...cloneDoc(raw), id, duration: round3(duration), start: 0 } as unknown as Item
        if ("asset_id" in item && item.asset_id && !doc.assets[item.asset_id]) {
          throw new TimelineOpError("unknown_asset", `素材不存在：${item.asset_id}（先 add_asset）`, i)
        }
        if (track.kind === "main") {
          const idx = op.index === undefined ? track.items.length : Math.max(0, Math.min(track.items.length, Math.trunc(num(op.index, "index", i))))
          track.items.splice(idx, 0, item)
          relayoutMain(track)
        } else {
          item.start = round3(Math.max(0, num(raw.start ?? 0, "item.start", i)))
          track.items.push(item)
          track.items.sort((a, b) => a.start - b.start)
        }
        added.add(id)
        break
      }
      case "remove_item": {
        const f = mustItem(doc, op.item_id, i)
        assertEditable(f.track, f.item, i)
        f.track.items.splice(f.index, 1)
        relayoutMain(f.track)
        if (added.has(op.item_id)) added.delete(op.item_id)
        else removed.add(op.item_id)
        break
      }
      case "move_item": {
        const f = mustItem(doc, op.item_id, i)
        assertEditable(f.track, f.item, i)
        const dest = op.to_track_id ? mustTrack(doc, op.to_track_id, i) : f.track
        if (dest.locked) throw new TimelineOpError("track_locked", `轨道已锁定：${dest.id}`, i)
        if (!TRACK_ACCEPTS[dest.kind].includes(f.item.type)) {
          throw new TimelineOpError("item_type_mismatch", `${dest.kind} 轨不接受 ${f.item.type} 片段`, i)
        }
        f.track.items.splice(f.index, 1)
        if (dest.kind === "main") {
          const idx = op.index === undefined ? dest.items.length : Math.max(0, Math.min(dest.items.length, Math.trunc(num(op.index, "index", i))))
          dest.items.splice(idx, 0, f.item)
        } else {
          f.item.start = round3(Math.max(0, num(op.start ?? f.item.start, "start", i)))
          dest.items.push(f.item)
          dest.items.sort((a, b) => a.start - b.start)
        }
        relayoutMain(f.track)
        relayoutMain(dest)
        touch(op.item_id)
        break
      }
      case "trim_item": {
        const f = mustItem(doc, op.item_id, i)
        assertEditable(f.track, f.item, i)
        const to = num(op.to, "to", i)
        const it = f.item
        const end = it.start + it.duration
        const speed = "speed" in it && typeof it.speed === "number" ? it.speed : 1
        if (op.edge === "end") {
          const dur = round3(to - it.start)
          if (dur < MIN_DURATION) throw new TimelineOpError("bad_duration", `裁剪后时长必须 ≥ ${MIN_DURATION}s`, i)
          it.duration = dur
        } else {
          const delta = round3(to - it.start)
          const dur = round3(end - to)
          if (dur < MIN_DURATION) throw new TimelineOpError("bad_duration", `裁剪后时长必须 ≥ ${MIN_DURATION}s`, i)
          if ("in" in it && typeof it.in === "number") {
            const nextIn = it.in + delta * speed
            if (nextIn < -EPS) throw new TimelineOpError("trim_before_source", "入点不能早于素材起点", i)
            it.in = round3(Math.max(0, nextIn))
          }
          it.duration = dur
          if (f.track.kind !== "main") it.start = round3(to)
        }
        relayoutMain(f.track)
        touch(op.item_id)
        break
      }
      case "split_item": {
        const f = mustItem(doc, op.item_id, i)
        assertEditable(f.track, f.item, i)
        const at = num(op.at, "at", i)
        const it = f.item
        const rel = round3(at - it.start)
        if (rel < MIN_DURATION || it.duration - rel < MIN_DURATION) {
          throw new TimelineOpError("split_out_of_range", `切点必须落在片段内部（${it.start}~${itemEnd(it)}s）`, i)
        }
        const used = new Set(allIds(doc).items)
        const newId = op.new_id && !used.has(op.new_id) ? op.new_id : nextNumericId("i", used)
        const second = cloneDoc(it) as Item
        second.id = newId
        second.start = round3(it.start + rel)
        second.duration = round3(it.duration - rel)
        delete second.transition_out
        const speed = "speed" in it && typeof it.speed === "number" ? it.speed : 1
        if ("in" in second && "in" in it && typeof it.in === "number") second.in = round3(it.in + rel * speed)
        if ("fade_in" in second) delete second.fade_in
        if (it.keyframes) {
          const a: Item["keyframes"] = {}
          const b: Item["keyframes"] = {}
          for (const [prop, kfs] of Object.entries(it.keyframes)) {
            if (!kfs || kfs.length === 0) continue
            const p = prop as AnimatableProp
            const base = kfs[0].value
            const left = kfs.filter((k) => k.t < rel - EPS)
            left.push({ t: rel, value: sampleKeyframes(kfs, rel, base), ease: "linear" })
            const right = kfs.filter((k) => k.t > rel + EPS).map((k) => ({ ...k, t: round3(k.t - rel) }))
            right.unshift({ t: 0, value: sampleKeyframes(kfs, rel, base), ease: kfs.find((k) => k.t <= rel)?.ease ?? "linear" })
            a[p] = left
            b[p] = right
          }
          it.keyframes = a
          second.keyframes = b
        }
        if ("fade_out" in it) delete (it as { fade_out?: number }).fade_out
        const carryTransition = it.transition_out
        delete it.transition_out
        if (carryTransition) second.transition_out = carryTransition
        it.duration = rel
        f.track.items.splice(f.index + 1, 0, second)
        if (f.track.kind !== "main") f.track.items.sort((x, y) => x.start - y.start)
        relayoutMain(f.track)
        touch(op.item_id)
        added.add(newId)
        break
      }
      case "set_props": {
        const f = mustItem(doc, op.item_id, i)
        const onlyLock = Object.keys(op.props).every((k) => k === "locked")
        if (!onlyLock) assertEditable(f.track, f.item, i)
        for (const [k, v] of Object.entries(op.props)) {
          const root = k.split(".")[0]
          if (PROTECTED_PROPS.has(root)) throw new TimelineOpError("protected_prop", `属性不可经 set_props 修改：${root}（请用对应 op）`, i)
          if (root === "asset_id" && typeof v === "string" && !doc.assets[v]) throw new TimelineOpError("unknown_asset", `素材不存在：${v}`, i)
          if (root === "duration") {
            const d = num(v, "duration", i)
            if (d < MIN_DURATION) throw new TimelineOpError("bad_duration", `时长必须 ≥ ${MIN_DURATION}s`, i)
          }
          setPath(f.item as unknown as Record<string, unknown>, k, v)
        }
        if (f.track.kind !== "main") f.track.items.sort((x, y) => x.start - y.start)
        relayoutMain(f.track)
        touch(op.item_id)
        break
      }
      case "set_keyframes": {
        const f = mustItem(doc, op.item_id, i)
        assertEditable(f.track, f.item, i)
        if (op.keyframes === null || op.keyframes.length === 0) {
          if (f.item.keyframes) {
            delete f.item.keyframes[op.prop]
            if (Object.keys(f.item.keyframes).length === 0) delete f.item.keyframes
          }
        } else {
          const kfs = [...op.keyframes].sort((a, b) => a.t - b.t)
          for (const k of kfs) {
            num(k.t, "keyframe.t", i)
            num(k.value, "keyframe.value", i)
            if (k.t < -EPS || k.t > f.item.duration + EPS) {
              throw new TimelineOpError("keyframe_out_of_range", `关键帧 t=${k.t} 超出片段时长 ${f.item.duration}s`, i)
            }
          }
          for (let k = 1; k < kfs.length; k++) {
            if (!(kfs[k].t > kfs[k - 1].t)) throw new TimelineOpError("keyframe_order", "关键帧 t 必须严格递增", i)
          }
          f.item.keyframes = { ...(f.item.keyframes ?? {}), [op.prop]: kfs.map((k) => ({ t: round3(k.t), value: k.value, ease: k.ease ?? "linear" })) }
        }
        touch(op.item_id)
        break
      }
      case "set_transition": {
        const f = mustItem(doc, op.item_id, i)
        if (f.track.kind !== "main") throw new TimelineOpError("transition_not_main", "转场只能挂在主轨接缝上", i)
        assertEditable(f.track, f.item, i)
        if (op.transition === null) delete f.item.transition_out
        else {
          const d = num(op.transition.duration, "transition.duration", i)
          if (d < 0) throw new TimelineOpError("bad_arg", "转场时长不能为负", i)
          if (!op.transition.type) throw new TimelineOpError("bad_arg", "transition.type 必填", i)
          if (f.index === f.track.items.length - 1) throw new TimelineOpError("transition_on_last", "最后一个片段后面没有接缝，不能挂转场", i)
          f.item.transition_out = { type: op.transition.type, duration: round3(d), ...(op.transition.ease ? { ease: op.transition.ease } : {}) }
        }
        relayoutMain(f.track)
        touch(op.item_id)
        break
      }
      case "add_track": {
        if (op.kind === "main") throw new TimelineOpError("main_track_unique", "主轨只能有一条", i)
        if (!(op.kind in TRACK_ACCEPTS)) throw new TimelineOpError("bad_arg", `未知轨道类型：${String(op.kind)}`, i)
        const used = new Set(allIds(doc).tracks)
        const id = op.id && !used.has(op.id) ? op.id : nextNumericId("tr", used)
        if (op.id && used.has(op.id)) throw new TimelineOpError("dup_track_id", `轨道 id 已存在：${op.id}`, i)
        const track: Track = { id, kind: op.kind, items: [] }
        const idx = op.index === undefined ? defaultTrackIndex(doc, op.kind) : Math.max(0, Math.min(doc.tracks.length, Math.trunc(num(op.index, "index", i))))
        doc.tracks.splice(idx, 0, track)
        break
      }
      case "remove_track": {
        const t = mustTrack(doc, op.track_id, i)
        if (t.kind === "main") throw new TimelineOpError("main_track_unique", "主轨不能删除", i)
        if (t.locked) throw new TimelineOpError("track_locked", `轨道已锁定：${t.id}`, i)
        for (const it of t.items) {
          if (added.has(it.id)) added.delete(it.id)
          else removed.add(it.id)
        }
        doc.tracks = doc.tracks.filter((x) => x.id !== t.id)
        break
      }
      case "reorder_track": {
        const t = mustTrack(doc, op.track_id, i)
        if (t.kind === "main") throw new TimelineOpError("main_track_unique", "主轨位置固定", i)
        doc.tracks = doc.tracks.filter((x) => x.id !== t.id)
        doc.tracks.splice(Math.max(0, Math.min(doc.tracks.length, Math.trunc(num(op.index, "index", i)))), 0, t)
        break
      }
      case "set_track": {
        const t = mustTrack(doc, op.track_id, i)
        if (op.muted !== undefined) t.muted = op.muted
        if (op.hidden !== undefined) t.hidden = op.hidden
        if (op.locked !== undefined) t.locked = op.locked
        break
      }
      case "set_canvas": {
        if (op.aspect) {
          const size = ASPECT_SIZES[op.aspect]
          if (!size) throw new TimelineOpError("bad_arg", `未知画幅：${op.aspect}`, i)
          doc.canvas.aspect = op.aspect
          doc.canvas.width = size.width
          doc.canvas.height = size.height
        }
        if (op.width !== undefined) doc.canvas.width = Math.round(num(op.width, "width", i))
        if (op.height !== undefined) doc.canvas.height = Math.round(num(op.height, "height", i))
        if (op.fps !== undefined) {
          const fps = num(op.fps, "fps", i)
          if (fps < 1 || fps > 120) throw new TimelineOpError("bad_arg", "fps 必须在 1~120", i)
          doc.canvas.fps = fps
        }
        if (op.background !== undefined) doc.canvas.background = String(op.background)
        break
      }
      case "set_title": {
        if (typeof op.title !== "string" || !op.title.trim()) throw new TimelineOpError("bad_arg", "title 必须是非空字符串", i)
        doc.title = op.title.trim().slice(0, 80)
        break
      }
      case "add_asset": {
        const a = op.asset
        if (!a || !a.id || !a.kind || !a.source) throw new TimelineOpError("bad_arg", "asset.id / kind / source 必填", i)
        if (a.kind === "timeline" && a.source.type === "timeline" && a.source.timeline_id === doc.id) {
          throw new TimelineOpError("nested_self", "时间线不能嵌套自己", i)
        }
        doc.assets[a.id] = cloneDoc(a)
        break
      }
      case "add_marker": {
        const used = new Set(allIds(doc).markers)
        const id = op.id && !used.has(op.id) ? op.id : nextNumericId("m", used)
        doc.markers.push({ id, t: round3(Math.max(0, num(op.t, "t", i))), ...(op.label ? { label: op.label } : {}) })
        doc.markers.sort((a, b) => a.t - b.t)
        break
      }
      case "remove_marker": {
        const before = doc.markers.length
        doc.markers = doc.markers.filter((m) => m.id !== op.id)
        if (doc.markers.length === before) throw new TimelineOpError("marker_not_found", `标记不存在：${op.id}`, i)
        break
      }
      case "lock": {
        const f = mustItem(doc, op.item_id, i)
        f.item.locked = op.locked || undefined
        touch(op.item_id)
        break
      }
      case "group": {
        if (!Array.isArray(op.item_ids) || op.item_ids.length < 2) throw new TimelineOpError("bad_arg", "group 至少需要 2 个片段", i)
        const gid = op.group_id || nextNumericId("g", doc.tracks.flatMap((t) => t.items.map((x) => x.group_id ?? "")))
        for (const id of op.item_ids) {
          const f = mustItem(doc, id, i)
          assertEditable(f.track, f.item, i)
          f.item.group_id = gid
          touch(id)
        }
        break
      }
      default:
        throw new TimelineOpError("unknown_op", `未知 op：${String((op as { op?: unknown }).op)}`, i)
    }
  })

  const issues = validateDoc(doc)
  if (issues.length > 0) {
    throw new TimelineOpError("invalid_doc", `落盘前校验失败：${issues.slice(0, 3).map((x) => x.message).join("；")}`, null)
  }
  return { doc, added: [...added], removed: [...removed], modified: [...modified] }
}

/** 新轨默认插入位置：叠加/文字/特效在主轨上方，音频/字幕在主轨下方 */
function defaultTrackIndex(doc: TimelineDoc, kind: TrackKind): number {
  const mainIdx = doc.tracks.findIndex((t) => t.kind === "main")
  if (kind === "effect") return 0
  if (kind === "text") {
    const firstOverlay = doc.tracks.findIndex((t) => t.kind === "overlay" || t.kind === "main")
    return firstOverlay < 0 ? 0 : firstOverlay
  }
  if (kind === "overlay") return mainIdx < 0 ? 0 : mainIdx
  if (kind === "audio") {
    let last = mainIdx
    doc.tracks.forEach((t, k) => { if (t.kind === "audio") last = k })
    return last + 1
  }
  return doc.tracks.length
}

// ── 整段写回的 diff 摘要 ────────────────────────────────────────────────────

export interface DocDiff {
  added: string[]
  removed: string[]
  modified: string[]
  tracks_changed: boolean
  canvas_changed: boolean
  summary: string
}

export function diffDocs(a: TimelineDoc, b: TimelineDoc): DocDiff {
  const ma = new Map<string, string>()
  const mb = new Map<string, string>()
  for (const t of a.tracks) for (const it of t.items) ma.set(it.id, JSON.stringify([t.id, it]))
  for (const t of b.tracks) for (const it of t.items) mb.set(it.id, JSON.stringify([t.id, it]))
  const added = [...mb.keys()].filter((k) => !ma.has(k))
  const removed = [...ma.keys()].filter((k) => !mb.has(k))
  const modified = [...mb.keys()].filter((k) => ma.has(k) && ma.get(k) !== mb.get(k))
  const tracksChanged = JSON.stringify(a.tracks.map((t) => [t.id, t.kind, t.muted, t.hidden, t.locked])) !== JSON.stringify(b.tracks.map((t) => [t.id, t.kind, t.muted, t.hidden, t.locked]))
  const canvasChanged = JSON.stringify(a.canvas) !== JSON.stringify(b.canvas)
  const parts: string[] = []
  if (added.length) parts.push(`新增 ${added.length}`)
  if (removed.length) parts.push(`删除 ${removed.length}`)
  if (modified.length) parts.push(`修改 ${modified.length}`)
  if (tracksChanged) parts.push("轨道变更")
  if (canvasChanged) parts.push("画幅变更")
  if (a.title !== b.title) parts.push("改名")
  return { added, removed, modified, tracks_changed: tracksChanged, canvas_changed: canvasChanged, summary: parts.join("，") || "无变化" }
}
