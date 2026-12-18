/**
 * 画面几何（纯函数，可单测）。
 * 单位约定（DSL 与引擎的契约，agent 工具描述里同步）：
 *  - transform.x / y：以画幅宽 / 高为单位的偏移，0 = 居中，±0.5 = 贴边；
 *  - transform.scale：相对「等比放入画幅」尺寸（contain）的倍数；
 *  - text.style.size：以 1080 高画幅为基准的像素，随实际画幅等比缩放；
 *  - shape.width / height：画幅宽 / 高的比例（默认 0.3）；
 *  - crop：四边各裁掉的比例（0–1）。
 */
import type { FrameLayer } from "../evaluate"

export interface Quad {
  cx: number
  cy: number
  w: number
  h: number
  rot: number
  anchorX: number
  anchorY: number
  /** u0,v0,u1,v1（含裁切与翻转） */
  uv: [number, number, number, number]
}

export function mediaQuad(layer: FrameLayer, srcW: number, srcH: number, W: number, H: number): Quad {
  const fit = Math.min(W / srcW, H / srcH)
  const c = layer.crop
  const l = clamp01(c?.left ?? 0), r = clamp01(c?.right ?? 0), t = clamp01(c?.top ?? 0), b = clamp01(c?.bottom ?? 0)
  const visW = Math.max(0.001, 1 - l - r)
  const visH = Math.max(0.001, 1 - t - b)
  let u0 = l, u1 = 1 - r
  let v0 = t, v1 = 1 - b
  if (layer.flip_h) [u0, u1] = [u1, u0]
  if (layer.flip_v) [v0, v1] = [v1, v0]
  return {
    cx: W / 2 + layer.x * W,
    cy: H / 2 + layer.y * H,
    w: srcW * fit * visW * layer.scale_x,
    h: srcH * fit * visH * layer.scale_y,
    rot: (layer.rotation * Math.PI) / 180,
    anchorX: layer.anchor_x,
    anchorY: layer.anchor_y,
    uv: [u0, v0, u1, v1],
  }
}

/** 自带像素尺寸的纹理（文字/形状/HTML）：按画幅像素 1:1 铺，scale 直接乘。 */
export function pixelQuad(layer: FrameLayer, texW: number, texH: number, W: number, H: number): Quad {
  // 字幕默认落在画面下三分之一处（transform 里 y=0 即默认位置）
  const baseY = layer.kind === "caption" ? 0.36 : 0
  let u0 = 0, u1 = 1
  let v0 = 0, v1 = 1
  if (layer.flip_h) [u0, u1] = [u1, u0]
  if (layer.flip_v) [v0, v1] = [v1, v0]
  return {
    cx: W / 2 + layer.x * W,
    cy: H / 2 + (layer.y + baseY) * H,
    w: texW * layer.scale_x,
    h: texH * layer.scale_y,
    rot: (layer.rotation * Math.PI) / 180,
    anchorX: layer.anchor_x,
    anchorY: layer.anchor_y,
    uv: [u0, v0, u1, v1],
  }
}

export function fontScale(H: number): number {
  return H / 1080
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(0.99, n))
}

/** 预览分辨率：长边不超过 1280、取偶数，保持画幅比；预览降质只发生在这里，导出另走原尺寸。 */
export function previewSize(width: number, height: number, maxSide = 1280): { w: number; h: number } {
  const k = Math.min(1, maxSide / Math.max(width, height))
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2)
  return { w: even(width), h: even(height) }
}
