import { test } from "node:test"
import assert from "node:assert/strict"
import { mediaQuad, pixelQuad, previewSize } from "./layout.ts"
import { componentToSvg, sanitizeComponent } from "./html-layer.ts"
import type { FrameLayer } from "../evaluate.ts"

const layer = (p: Partial<FrameLayer> = {}): FrameLayer => ({
  item_id: "i1", kind: "video", z: 0, local_t: 0, x: 0, y: 0, scale_x: 1, scale_y: 1, rotation: 0, anchor_x: 0.5, anchor_y: 0.5,
  opacity: 1, flip_h: false, flip_v: false, blend: "normal", filter: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, blur: 0 }, unsupported: [], ...p,
})

test("mediaQuad：contain 适配、偏移、裁切与翻转", () => {
  // 1920x1080 素材放进 1080x1920 竖屏：宽贴边
  const q = mediaQuad(layer(), 1920, 1080, 1080, 1920)
  assert.equal(Math.round(q.w), 1080)
  assert.equal(Math.round(q.h), 608)
  assert.deepEqual([q.cx, q.cy], [540, 960])
  const q2 = mediaQuad(layer({ x: 0.25, y: -0.1, scale_x: 2, scale_y: 2 }), 1000, 1000, 1000, 1000)
  assert.deepEqual([q2.cx, q2.cy, q2.w, q2.h], [750, 400, 2000, 2000])
  const q3 = mediaQuad(layer({ crop: { left: 0.25, right: 0.25, top: 0, bottom: 0 }, flip_h: true }), 1000, 1000, 1000, 1000)
  assert.equal(q3.w, 500)
  assert.deepEqual(q3.uv, [0.75, 0, 0.25, 1])
})

test("pixelQuad：字幕默认落下三分之一，文字不乘 contain", () => {
  const cap = pixelQuad(layer({ kind: "caption" }), 400, 80, 1920, 1080)
  assert.equal(Math.round(cap.cy), Math.round(540 + 0.36 * 1080))
  const txt = pixelQuad(layer({ kind: "text", y: -0.2 }), 400, 80, 1920, 1080)
  assert.equal(Math.round(txt.cy), Math.round(540 - 216))
})

test("previewSize：长边封顶 1280、取偶、保比例", () => {
  assert.deepEqual(previewSize(1920, 1080), { w: 1280, h: 720 })
  assert.deepEqual(previewSize(1080, 1920), { w: 720, h: 1280 })
  assert.deepEqual(previewSize(640, 360), { w: 640, h: 360 })
})

test("sanitizeComponent：剥脚本/事件/外链/@import，并如实上报；占位符转义替换", () => {
  const c = sanitizeComponent(
    {
      html: `<div onclick="x()"><script>alert(1)</script><img src="https://evil/x.png"><h1>{{title}}</h1><p style="background:url(http://e/x)">a</p></div>`,
      css: `@import url(https://e/a.css); .a{background:url(//e/b.png)}`,
    },
    { title: `<b>夏日</b>` },
  )
  assert.ok(!/script|onclick|evil|@import|http/i.test(c.html + c.css), c.html + c.css)
  assert.ok(c.html.includes("&lt;b&gt;夏日&lt;/b&gt;"))
  for (const k of ["script", "event_handler", "external_url", "css_import"]) assert.ok(c.stripped.includes(k), k)
  const clean = sanitizeComponent({ html: "<h1>{{a.b}}</h1>", css: "h1{color:red}" }, { a: { b: 7 } })
  assert.deepEqual(clean.stripped, [])
  assert.ok(clean.html.includes("<h1>7</h1>"))
  const svg = decodeURIComponent(componentToSvg(clean, 100, 50).split(",")[1])
  assert.ok(svg.includes("foreignObject") && svg.includes('width="100"'))
})
