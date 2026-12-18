/**
 * WebGL2 渲染后端（RenderBackend：init / draw(FrameDesc)；P2 WebGPU 实现同一接口）。
 * 场景先画进离屏纹理 A；调节层对 A 整体做调色再回写；最后上屏。
 * 纹理一律预乘 alpha。文字/形状/HTML 先在 2D canvas 栅格化，按内容缓存成纹理。
 */
import type { BlendMode } from "../core";
import type { FrameDesc, FrameLayer } from "../evaluate";
import { fontScale, mediaQuad, pixelQuad, type Quad } from "./layout";

export type TexSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap;
export interface SourceInfo {
  src: TexSource;
  w: number;
  h: number;
  /** video：同一元素帧号变了才需要重传；这里每帧都传，浏览器自己去重 */
  dynamic: boolean;
}
export interface DrawHooks {
  /** 视频/图片素材：未就绪返回 null（该层不画） */
  media(layer: FrameLayer): SourceInfo | null;
  /** HTML 组件栅格图：未就绪返回 null */
  html(layer: FrameLayer, w: number, h: number): SourceInfo | null;
}

const VS = `#version 300 es
in vec2 a_pos;
uniform vec2 u_canvas; uniform vec2 u_center; uniform vec2 u_size; uniform float u_rot; uniform vec2 u_anchor; uniform vec4 u_uv;
out vec2 v_uv;
void main(){
  vec2 local=(a_pos-u_anchor)*u_size;
  float c=cos(u_rot), s=sin(u_rot);
  vec2 p=u_center+vec2(local.x*c-local.y*s, local.x*s+local.y*c);
  gl_Position=vec4(p.x/u_canvas.x*2.0-1.0, 1.0-p.y/u_canvas.y*2.0, 0.0, 1.0);
  v_uv=mix(u_uv.xy,u_uv.zw,a_pos);
}`;
const FS = `#version 300 es
precision highp float;
in vec2 v_uv; uniform sampler2D u_tex; uniform float u_opacity; uniform vec4 u_adj;
out vec4 o;
void main(){
  vec4 c=texture(u_tex,v_uv);
  vec3 rgb=c.a>0.0?c.rgb/c.a:c.rgb;
  rgb+=u_adj.x;
  rgb=(rgb-0.5)*(1.0+u_adj.y)+0.5;
  float l=dot(rgb,vec3(0.2126,0.7152,0.0722));
  rgb=mix(vec3(l),rgb,1.0+u_adj.z);
  rgb+=vec3(u_adj.w*0.1,0.0,-u_adj.w*0.1);
  rgb=clamp(rgb,0.0,1.0);
  o=vec4(rgb*c.a,c.a)*u_opacity;
}`;

const MAX_RASTER = 48;

interface Raster { tex: WebGLTexture; w: number; h: number; used: number }
interface Target { fbo: WebGLFramebuffer; tex: WebGLTexture }

export class WebGL2Backend {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private vao: WebGLVertexArrayObject;
  private mediaTex: WebGLTexture;
  private targets: Target[] = [];
  private rasters = new Map<string, Raster>();
  private tick = 0;
  width = 0;
  height = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error("webgl2_unavailable");
    this.gl = gl;
    this.prog = this.program(VS, FS);
    for (const n of ["u_canvas", "u_center", "u_size", "u_rot", "u_anchor", "u_uv", "u_tex", "u_opacity", "u_adj"]) this.loc[n] = gl.getUniformLocation(this.prog, n);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(this.prog, "a_pos");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.mediaTex = this.newTexture();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  resize(w: number, h: number): void {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    const gl = this.gl;
    for (const t of this.targets) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    }
    this.targets = [this.makeTarget(), this.makeTarget()];
  }

  draw(frame: FrameDesc, hooks: DrawHooks): void {
    const gl = this.gl;
    const W = this.width, H = this.height;
    this.tick++;
    let [cur, alt] = this.targets;
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.loc.u_canvas, W, H);
    gl.uniform1i(this.loc.u_tex, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, W, H);

    gl.bindFramebuffer(gl.FRAMEBUFFER, cur.fbo);
    const [br, bg, bb] = hex(frame.background);
    gl.clearColor(br, bg, bb, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);

    for (const layer of frame.layers) {
      if (layer.opacity <= 0.001) continue;
      if (layer.kind === "adjust") {
        // 调色整幅：先把 cur 原样拷到 alt，再把调色后的 cur 按不透明度叠上去，最后互换
        gl.bindFramebuffer(gl.FRAMEBUFFER, alt.fbo);
        gl.disable(gl.BLEND);
        this.fullQuad(cur.tex, 1, [0, 0, 0, 0]);
        gl.enable(gl.BLEND);
        this.setBlend("normal");
        this.fullQuad(cur.tex, layer.opacity, [layer.filter.brightness, layer.filter.contrast, layer.filter.saturation, layer.filter.temperature]);
        [cur, alt] = [alt, cur];
        continue;
      }
      let info: SourceInfo | null = null;
      let quad: Quad | null = null;
      if (layer.kind === "video" || layer.kind === "image") {
        info = hooks.media(layer);
        if (info) quad = mediaQuad(layer, info.w, info.h, W, H);
      } else if (layer.kind === "text" || layer.kind === "caption") {
        const r = this.textRaster(layer);
        if (r) {
          this.drawRaster(cur, r, layer);
          continue;
        }
      } else if (layer.kind === "shape") {
        const r = this.shapeRaster(layer);
        if (r) {
          this.drawRaster(cur, r, layer);
          continue;
        }
      } else if (layer.kind === "html") {
        info = hooks.html(layer, W, H);
        if (info) quad = pixelQuad(layer, info.w, info.h, W, H);
      } else if (layer.kind === "timeline" && layer.group) {
        // 嵌套时间线：子帧里的层逐个并入（变换继承留 P1，P0 只合成子帧本身）
        for (const sub of layer.group.layers) {
          if (sub.kind === "video" || sub.kind === "image") {
            const i2 = hooks.media(sub);
            if (i2) this.drawInfo(i2, mediaQuad(sub, i2.w, i2.h, W, H), { ...sub, opacity: sub.opacity * layer.opacity });
          }
        }
        continue;
      }
      if (info && quad) this.drawInfo(info, quad, layer);
    }
    // 上屏
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    this.fullQuad(cur.tex, 1, [0, 0, 0, 0]);
    this.gcRasters();
  }

  dispose(): void {
    const gl = this.gl;
    for (const r of this.rasters.values()) gl.deleteTexture(r.tex);
    for (const t of this.targets) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    }
    gl.deleteTexture(this.mediaTex);
    gl.deleteProgram(this.prog);
    this.rasters.clear();
  }

  /** 读回像素（黄金帧测试 / 联系表用） */
  readPixels(): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(this.width * this.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  // ── 内部 ───────────────────────────────────────────────

  private drawInfo(info: SourceInfo, quad: Quad, layer: FrameLayer): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.mediaTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, info.src);
    } catch {
      return; // 跨源被污染等：不画，状态由素材池上报
    }
    this.setBlend(layer.blend);
    this.drawQuad(quad, layer.opacity, [layer.filter.brightness, layer.filter.contrast, layer.filter.saturation, layer.filter.temperature]);
  }

  private drawRaster(_cur: Target, r: Raster, layer: FrameLayer): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, r.tex);
    r.used = this.tick;
    this.setBlend(layer.blend);
    this.drawQuad(pixelQuad(layer, r.w, r.h, this.width, this.height), layer.opacity, [0, 0, 0, 0]);
  }

  private fullQuad(tex: WebGLTexture, opacity: number, adj: [number, number, number, number]): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    this.drawQuad({ cx: this.width / 2, cy: this.height / 2, w: this.width, h: this.height, rot: 0, anchorX: 0.5, anchorY: 0.5, uv: [0, 0, 1, 1] }, opacity, adj, true);
  }

  private drawQuad(q: Quad, opacity: number, adj: number[], flipV = false): void {
    const gl = this.gl;
    gl.uniform2f(this.loc.u_center, q.cx, q.cy);
    gl.uniform2f(this.loc.u_size, q.w, q.h);
    gl.uniform1f(this.loc.u_rot, q.rot);
    gl.uniform2f(this.loc.u_anchor, q.anchorX, q.anchorY);
    // 视频/图片自上而下上传 → uv.v 向下；FBO 纹理天然上下颠倒，回读它时翻回来
    const uv = flipV ? [q.uv[0], q.uv[3], q.uv[2], q.uv[1]] : q.uv;
    gl.uniform4f(this.loc.u_uv, uv[0], uv[1], uv[2], uv[3]);
    gl.uniform1f(this.loc.u_opacity, opacity);
    gl.uniform4f(this.loc.u_adj, adj[0], adj[1], adj[2], adj[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private setBlend(mode: BlendMode): void {
    const gl = this.gl;
    switch (mode) {
      case "add": gl.blendFunc(gl.ONE, gl.ONE); break;
      case "multiply": gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA); break;
      case "screen": gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); break;
      default: gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  private textRaster(layer: FrameLayer): Raster | null {
    const t = layer.text;
    if (!t || !t.text) return null;
    const s = t.style;
    const H = this.height, W = this.width;
    const key = `T|${W}x${H}|${t.text}|${JSON.stringify(s)}`;
    return this.raster(key, () => {
      const px = Math.max(8, s.size * fontScale(H));
      const font = `${s.weight ?? 600} ${px}px ${s.font ? `"${s.font}", ` : ""}system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      const m = document.createElement("canvas").getContext("2d")!;
      m.font = font;
      const maxW = W * 0.9;
      const lines = wrap(m, t.text, maxW);
      const lh = px * (s.line_height ?? 1.25);
      const pad = Math.ceil(px * 0.35 + (s.stroke?.width ?? 0) * fontScale(H) + (s.shadow ? Math.abs(s.shadow.blur) + Math.max(Math.abs(s.shadow.x), Math.abs(s.shadow.y)) : 0));
      const wText = Math.ceil(Math.max(...lines.map((l) => m.measureText(l).width), 1));
      const cw = Math.min(W * 2, wText + pad * 2), ch = Math.ceil(lh * lines.length + pad * 2);
      const c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      const g = c.getContext("2d")!;
      if (s.background) {
        g.fillStyle = s.background;
        g.fillRect(0, 0, cw, ch);
      }
      g.font = font;
      g.textBaseline = "middle";
      const align = s.align ?? "center";
      g.textAlign = align;
      const ax = align === "left" ? pad : align === "right" ? cw - pad : cw / 2;
      if (s.shadow) {
        g.shadowColor = s.shadow.color; g.shadowBlur = s.shadow.blur * fontScale(H);
        g.shadowOffsetX = s.shadow.x * fontScale(H); g.shadowOffsetY = s.shadow.y * fontScale(H);
      }
      lines.forEach((line, i) => {
        const y = pad + lh * i + lh / 2;
        if (s.stroke && s.stroke.width > 0) {
          g.lineJoin = "round";
          g.lineWidth = s.stroke.width * fontScale(H) * 2;
          g.strokeStyle = s.stroke.color;
          g.strokeText(line, ax, y);
        }
        g.fillStyle = s.color;
        g.fillText(line, ax, y);
      });
      return c;
    });
  }

  private shapeRaster(layer: FrameLayer): Raster | null {
    const sh = layer.shape;
    if (!sh) return null;
    const W = this.width, H = this.height;
    const key = `S|${W}x${H}|${JSON.stringify(sh)}`;
    return this.raster(key, () => {
      const w = Math.max(2, Math.round((sh.width ?? 0.3) * W));
      const h = Math.max(2, Math.round((sh.height ?? (sh.shape === "line" ? 0.004 : 0.3)) * H));
      const sw = (sh.stroke?.width ?? 0) * fontScale(H);
      const pad = Math.ceil(sw);
      const c = document.createElement("canvas");
      c.width = w + pad * 2; c.height = h + pad * 2;
      const g = c.getContext("2d")!;
      g.translate(pad, pad);
      g.fillStyle = sh.fill ?? "#ffffff";
      if (sh.stroke) { g.strokeStyle = sh.stroke.color; g.lineWidth = sw; }
      if (sh.shape === "ellipse") {
        g.beginPath(); g.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (sh.fill !== undefined || !sh.stroke) g.fill();
      } else if (sh.shape === "path" && sh.path) {
        g.save(); g.scale(w / 100, h / 100);
        const p = new Path2D(sh.path);
        g.fill(p); if (sh.stroke) g.stroke(p);
        g.restore();
        return c;
      } else {
        const r = Math.min((sh.radius ?? 0) * fontScale(H), w / 2, h / 2);
        g.beginPath();
        if (r > 0) g.roundRect(0, 0, w, h, r); else g.rect(0, 0, w, h);
        if (sh.fill !== undefined || !sh.stroke) g.fill();
      }
      if (sh.stroke) g.stroke();
      return c;
    });
  }

  private raster(key: string, make: () => HTMLCanvasElement): Raster {
    const hit = this.rasters.get(key);
    if (hit) { hit.used = this.tick; return hit; }
    const c = make();
    const tex = this.newTexture();
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    const r = { tex, w: c.width, h: c.height, used: this.tick };
    this.rasters.set(key, r);
    return r;
  }

  private gcRasters(): void {
    if (this.rasters.size <= MAX_RASTER) return;
    const ranked = [...this.rasters.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [k, r] of ranked) {
      if (this.rasters.size <= MAX_RASTER) break;
      this.gl.deleteTexture(r.tex);
      this.rasters.delete(k);
    }
  }

  private newTexture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private makeTarget(): Target {
    const gl = this.gl;
    const tex = this.newTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fbo, tex };
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
    return p;
  }
}

function hex(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const ch of [...para]) {
      if (g.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; } else line += ch;
    }
    out.push(line);
  }
  return out;
}
