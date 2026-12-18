/**
 * evaluate：给出时刻 t 的帧描述（纯函数）。
 * 不读任何播放状态；同一 (graph, t) 永远得到逐字节相同的结果——预览与导出一致的根基。
 */
import {
  type AssetRef,
  type BlendMode,
  type Crop,
  type Item,
  type Keyframe,
  type Mask,
  type TextStyle,
  type HtmlComponent,
  applyEase,
  sampleKeyframes,
} from "./core"
import type { AudioSource, LayerKind, RenderGraph, RenderLayer } from "./compile"

export interface FrameLayer {
  item_id: string
  kind: LayerKind
  z: number
  /** 片段内局部时间（秒，已含变速前的时间轴时长口径） */
  local_t: number
  asset_id?: string
  asset?: AssetRef | null
  /** 素材内应取的帧时间（秒）；仅 video / 嵌套 */
  source_time?: number
  x: number
  y: number
  scale_x: number
  scale_y: number
  rotation: number
  anchor_x: number
  anchor_y: number
  opacity: number
  crop?: Crop
  flip_h: boolean
  flip_v: boolean
  blend: BlendMode
  mask?: Mask
  filter: { brightness: number; contrast: number; saturation: number; temperature: number; blur: number }
  text?: { text: string; style: TextStyle }
  shape?: { shape: string; path?: string; fill?: string; stroke?: { color: string; width: number }; radius?: number; width?: number; height?: number }
  html?: { component: HtmlComponent; props: Record<string, unknown> }
  /** kind=timeline：子帧 */
  group?: FrameDesc
  unsupported: string[]
}

export interface FrameDesc {
  t: number
  width: number
  height: number
  background: string
  /** 自下而上的绘制顺序 */
  layers: FrameLayer[]
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6

function kf(it: Item, prop: string, rel: number, base: number): number {
  const k = (it.keyframes as Record<string, Keyframe[] | undefined> | undefined)?.[prop]
  return sampleKeyframes(k, rel, base)
}

function fadeFactor(rel: number, dur: number, fin?: number, fout?: number): number {
  let f = 1
  if (fin && fin > 0 && rel < fin) f = Math.min(f, rel / fin)
  if (fout && fout > 0 && rel > dur - fout) f = Math.min(f, (dur - rel) / fout)
  return Math.max(0, Math.min(1, f))
}

function transitionOpacity(graph: RenderGraph, layer: RenderLayer, t: number): number {
  let o = 1
  for (const tr of graph.transitions) {
    if (t < tr.start || t >= tr.end) continue
    const span = tr.end - tr.start
    const p = span > 0 ? applyEase(tr.ease ?? "linear", (t - tr.start) / span) : 1
    const fade = tr.type === "fade"
    if (layer.item.id === tr.from_id) o *= fade ? Math.max(0, 1 - p * 2) : 1
    if (layer.item.id === tr.to_id) o *= fade ? Math.max(0, p * 2 - 1) : p
  }
  return o
}

function evalLayer(graph: RenderGraph, layer: RenderLayer, t: number): FrameLayer {
  const it = layer.item
  const rel = Math.max(0, Math.min(it.duration, t - layer.start))
  const tf = "transform" in it ? it.transform : undefined
  const base = {
    x: tf?.x ?? 0, y: tf?.y ?? 0, scale: tf?.scale ?? 1, rotation: tf?.rotation ?? 0, opacity: tf?.opacity ?? 1,
  }
  let scale = kf(it, "scale", rel, base.scale)
  if (it.type === "image" && it.motion === "ken_burns") scale *= 1 + 0.12 * (it.duration > 0 ? rel / it.duration : 0)
  const sx = kf(it, "scale_x", rel, tf?.scale_x ?? 1)
  const sy = kf(it, "scale_y", rel, tf?.scale_y ?? 1)
  let opacity = kf(it, "opacity", rel, base.opacity)
  if (it.type === "video" || it.type === "image") opacity *= fadeFactor(rel, it.duration, it.fade_in, it.fade_out)
  opacity *= transitionOpacity(graph, layer, t)

  const f = (it.type === "video" || it.type === "image" || it.type === "adjust") ? it.filter : undefined
  const filter = {
    brightness: r6(kf(it, "brightness", rel, f?.brightness ?? 0)),
    contrast: r6(kf(it, "contrast", rel, f?.contrast ?? 0)),
    saturation: r6(kf(it, "saturation", rel, f?.saturation ?? 0)),
    temperature: r6(kf(it, "temperature", rel, f?.temperature ?? 0)),
    blur: r6(kf(it, "blur", rel, f?.blur ?? 0)),
  }

  const out: FrameLayer = {
    item_id: it.id,
    kind: layer.kind,
    z: layer.z,
    local_t: r6(rel),
    x: r6(kf(it, "x", rel, base.x)),
    y: r6(kf(it, "y", rel, base.y)),
    scale_x: r6(scale * sx),
    scale_y: r6(scale * sy),
    rotation: r6(kf(it, "rotation", rel, base.rotation)),
    anchor_x: tf?.anchor_x ?? 0.5,
    anchor_y: tf?.anchor_y ?? 0.5,
    opacity: r6(Math.max(0, Math.min(1, opacity))),
    flip_h: "flip_h" in it ? !!it.flip_h : false,
    flip_v: "flip_v" in it ? !!it.flip_v : false,
    blend: "blend" in it && it.blend ? it.blend : "normal",
    filter,
    unsupported: layer.unsupported,
  }
  if (layer.asset || "asset_id" in it) {
    out.asset_id = "asset_id" in it ? it.asset_id : undefined
    out.asset = layer.asset
  }
  if ("crop" in it && it.crop) out.crop = it.crop
  if ("mask" in it && it.mask) out.mask = it.mask
  if (it.type === "video" || it.type === "timeline") {
    const rawT = it.in + rel * it.speed
    out.source_time = r6(Math.max(0, rawT))
  }
  if (it.type === "text") out.text = { text: it.text, style: it.style }
  if (it.type === "caption") out.text = { text: it.text, style: { size: 48, color: "#ffffff", align: "center", stroke: { color: "#000000", width: 3 } } }
  if (it.type === "shape") out.shape = { shape: it.shape, path: it.path, fill: it.fill, stroke: it.stroke, radius: it.radius, width: it.width, height: it.height }
  if (it.type === "html") out.html = { component: it.component, props: it.props }
  if (it.type === "timeline" && layer.nested) {
    out.group = evaluate(layer.nested, Math.min(layer.nested.duration, it.in + rel * it.speed))
  }
  return out
}

export function evaluate(graph: RenderGraph, t: number): FrameDesc {
  const tt = r6(Math.max(0, t))
  const layers: FrameLayer[] = []
  for (const layer of graph.layers) {
    if (layer.item.disabled) continue
    if (tt < layer.start || tt >= layer.end) continue
    layers.push(evalLayer(graph, layer, tt))
  }
  return { t: tt, width: graph.canvas.width, height: graph.canvas.height, background: graph.canvas.background, layers }
}

/** 音频源在时刻 t 的增益（含音量关键帧与淡入淡出；静音轨为 0） */
export function audioGainAt(src: AudioSource, t: number): number {
  if (src.muted || t < src.start || t >= src.end) return 0
  const dur = src.end - src.start
  const rel = t - src.start
  const vol = sampleKeyframes(src.volume_keyframes, rel, src.volume)
  return r6(Math.max(0, vol * fadeFactor(rel, dur, src.fade_in, src.fade_out)))
}
