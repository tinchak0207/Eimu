/**
 * compile：TimelineDoc → RenderGraph（纯函数，无任何运行时状态）。
 * 职责：校验、推导主轨磁吸时间、展开嵌套时间线、解析转场重叠区、
 * 把所有效果映射到「引擎能力表」，不支持的回填 unsupported（禁止静默降级）。
 */
import {
  type AssetRef,
  type Item,
  type Keyframe,
  type TimelineDoc,
  type Track,
  type TrackKind,
  type Transition,
  docDuration,
  layoutMainStarts,
  round3,
  validateDoc,
} from "./core.ts"

export class TimelineCompileError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = "TimelineCompileError"
    this.code = code
  }
}

/** 本机引擎当前（P0）能渲染的转场类型；其余按叠化显示并标 unsupported */
export const SUPPORTED_TRANSITIONS = new Set(["dissolve", "fade"])
export const MAX_NEST_DEPTH = 8

export type LayerKind = "video" | "image" | "text" | "caption" | "shape" | "html" | "adjust" | "timeline"

export interface RenderLayer {
  item: Item
  kind: LayerKind
  track_id: string
  track_kind: TrackKind
  /** 越大越靠上（后绘制） */
  z: number
  start: number
  end: number
  asset: AssetRef | null
  /** kind=timeline 时：被展开的子图 */
  nested: RenderGraph | null
  unsupported: string[]
}

export interface RenderTransition {
  from_id: string
  to_id: string
  start: number
  end: number
  type: string
  ease: Transition["ease"]
  supported: boolean
}

export interface AudioSource {
  item_id: string
  asset_id: string
  /** 来自 audio 片段还是视频自带音轨 */
  origin: "audio" | "video"
  role: "bgm" | "sfx" | "voice"
  start: number
  end: number
  in: number
  speed: number
  volume: number
  fade_in: number
  fade_out: number
  loop: boolean
  duck_under: string[]
  muted: boolean
  volume_keyframes?: Keyframe[]
}

export interface RenderGraph {
  timeline_id: string
  version: number
  duration: number
  canvas: TimelineDoc["canvas"]
  layers: RenderLayer[]
  transitions: RenderTransition[]
  audio: AudioSource[]
  unsupported: { item_id: string; reasons: string[] }[]
}

export interface CompileOptions {
  /** 解析嵌套时间线；返回 null 视为缺失 */
  resolve?: (timelineId: string) => TimelineDoc | null
}

function layerKind(it: Exclude<Item, { type: "audio" }>): LayerKind {
  return it.type
}

/** 引擎能力表：返回该片段当前不能渲染的原因（人话） */
export function unsupportedReasons(it: Item, track: Track): string[] {
  const out: string[] = []
  if (it.type === "video" || it.type === "image") {
    if (it.blend && it.blend !== "normal") out.push(`混合模式「${it.blend}」预览暂不支持`)
    if (it.mask) out.push("遮罩预览暂不支持")
    if (it.filter?.lut) out.push("LUT 调色预览暂不支持")
    if (it.filter?.blur) out.push("模糊预览暂不支持")
  }
  if (it.type === "video") {
    if (it.speed_curve) out.push("曲线变速预览暂不支持")
    if (it.reversed) out.push("倒放预览暂不支持")
  }
  if (it.type === "adjust") {
    if (it.lut_asset_id || it.filter.lut) out.push("LUT 调色预览暂不支持")
    if (it.filter.blur) out.push("模糊预览暂不支持")
  }
  if (it.type === "text") {
    if (it.anim_in || it.anim_out || it.anim_loop) out.push("文字入场/出场/循环动画预览暂不支持")
  }
  if (it.keyframes?.blur || it.keyframes?.mask_feather || it.keyframes?.crop) {
    out.push("该属性的关键帧预览暂不支持")
  }
  if (it.transition_out && track.kind === "main" && !SUPPORTED_TRANSITIONS.has(it.transition_out.type)) {
    out.push(`转场「${it.transition_out.type}」预览暂不支持，按叠化显示`)
  }
  return out
}

function compileInner(doc: TimelineDoc, opts: CompileOptions, chain: string[]): RenderGraph {
  if (chain.includes(doc.id)) {
    throw new TimelineCompileError("nested_cycle", `嵌套时间线出现环：${[...chain, doc.id].join(" → ")}`)
  }
  if (chain.length >= MAX_NEST_DEPTH) {
    throw new TimelineCompileError("nested_too_deep", `嵌套层数超过上限 ${MAX_NEST_DEPTH}`)
  }
  const issues = validateDoc(doc)
  if (issues.length) throw new TimelineCompileError("invalid_doc", issues.slice(0, 3).map((i) => i.message).join("；"))

  // 磁吸：以推导值为准，忽略存储缓存值
  const tracks: Track[] = doc.tracks.map((t) => {
    if (t.kind !== "main") return t
    const starts = layoutMainStarts(t.items)
    return { ...t, items: t.items.map((it, i) => ({ ...it, start: starts[i] })) }
  })

  const layers: RenderLayer[] = []
  const audio: AudioSource[] = []
  const transitions: RenderTransition[] = []
  const unsupported: { item_id: string; reasons: string[] }[] = []

  // tracks 是「上层在前」；z 越大越靠上 → 数组越靠前 z 越大
  const visualTracks = tracks.filter((t) => t.kind !== "audio")
  const zOfTrack = new Map<string, number>()
  visualTracks.forEach((t, idx) => zOfTrack.set(t.id, (visualTracks.length - idx) * 1000))

  for (const track of tracks) {
    track.items.forEach((it, idx) => {
      if (it.disabled) return
      const reasons = unsupportedReasons(it, track)
      if (reasons.length) unsupported.push({ item_id: it.id, reasons })
      const start = round3(it.start)
      const end = round3(it.start + it.duration)

      if (track.kind === "audio" && it.type === "audio") {
        audio.push({
          item_id: it.id, asset_id: it.asset_id, origin: "audio", role: it.role, start, end, in: it.in,
          speed: it.speed, volume: it.volume, fade_in: it.fade_in ?? 0, fade_out: it.fade_out ?? 0, loop: !!it.loop,
          duck_under: it.duck_under ?? [], muted: !!track.muted, volume_keyframes: it.keyframes?.volume,
        })
        return
      }

      if (it.type === "audio") return // 音频片段只会出现在 audio 轨，已在上面分支处理
      const asset = "asset_id" in it ? doc.assets[it.asset_id] ?? null : null
      let nested: RenderGraph | null = null
      if (it.type === "timeline") {
        const tid = asset?.source.type === "timeline" ? asset.source.timeline_id : null
        const child = tid && opts.resolve ? opts.resolve(tid) : null
        if (!child) {
          reasons.push("嵌套时间线不可用（缺失或未提供）")
          if (!unsupported.find((u) => u.item_id === it.id)) unsupported.push({ item_id: it.id, reasons })
          else unsupported.find((u) => u.item_id === it.id)!.reasons.push(...reasons.slice(-1))
        } else {
          nested = compileInner(child, opts, [...chain, doc.id])
        }
      }

      layers.push({
        item: it,
        kind: layerKind(it),
        track_id: track.id,
        track_kind: track.kind,
        z: (zOfTrack.get(track.id) ?? 0) + (track.kind === "main" ? idx : 0),
        start, end, asset, nested,
        unsupported: reasons,
      })

      if (it.type === "video" && !track.hidden && asset?.probe?.has_audio !== false) {
        audio.push({
          item_id: it.id, asset_id: it.asset_id, origin: "video", role: "voice", start, end, in: it.in,
          speed: it.speed, volume: it.volume, fade_in: it.fade_in ?? 0, fade_out: it.fade_out ?? 0, loop: false,
          duck_under: [], muted: !!track.muted, volume_keyframes: it.keyframes?.volume,
        })
      }

      if (track.kind === "main" && it.transition_out) {
        const next = track.items[idx + 1]
        if (next) {
          const nstart = round3(layoutMainStarts(track.items)[idx + 1])
          if (nstart < end) {
            transitions.push({
              from_id: it.id, to_id: next.id, start: nstart, end,
              type: it.transition_out.type, ease: it.transition_out.ease,
              supported: SUPPORTED_TRANSITIONS.has(it.transition_out.type),
            })
          }
        }
      }
    })
  }

  layers.sort((a, b) => a.z - b.z || a.start - b.start)

  return {
    timeline_id: doc.id,
    version: doc.version,
    duration: docDuration({ ...doc, tracks }),
    canvas: doc.canvas,
    layers,
    transitions,
    audio,
    unsupported,
  }
}

export function compile(doc: TimelineDoc, opts: CompileOptions = {}): RenderGraph {
  return compileInner(doc, opts, [])
}

/**
 * 给文档里每个片段回填 unsupported（预览引擎当前渲染不了的效果）。
 * 返回新对象；编译失败（如嵌套循环）时原样返回。网关读取与浏览器展示共用，agent 因此能在 get 里看到。
 */
export function withUnsupported(doc: TimelineDoc): TimelineDoc {
  let graph: RenderGraph
  try {
    graph = compile(doc)
  } catch {
    return doc
  }
  const by = new Map(graph.unsupported.map((u) => [u.item_id, u.reasons]))
  return {
    ...doc,
    tracks: doc.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => {
        const r = by.get(it.id)
        if (r && r.length) return { ...it, unsupported: r } as typeof it
        if (it.unsupported && it.unsupported.length) {
          const { unsupported: _u, ...rest } = it
          void _u
          return rest as typeof it
        }
        return it
      }),
    })),
  }
}
