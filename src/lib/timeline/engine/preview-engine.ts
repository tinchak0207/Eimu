/**
 * 预览引擎：doc → compile → evaluate(t) → WebGL2 画面 + 媒体元素同步（音量即 audioGainAt）。
 * 画面只由 (doc, t) 决定；播放状态只影响「媒体元素该不该在走」。
 */
import type { TimelineDoc } from "../core";
import { compile, TimelineCompileError, type RenderGraph } from "../compile";
import { audioGainAt, evaluate, type FrameLayer } from "../evaluate";
import { WebGL2Backend, type SourceInfo } from "./gl";
import { componentToSvg, sanitizeComponent } from "./html-layer";
import { previewSize } from "./layout";
import { SourcePool, syncMedia } from "./sources";

export interface EngineStatus {
  /** 编译失败（例如嵌套循环） */
  error: string | null;
  /** 读取失败的素材 id */
  failedAssets: string[];
  /** 仍在加载的可见素材数 */
  loading: number;
  /** 被剥掉内容的 html 片段 */
  htmlStripped: { item_id: string; what: string[] }[];
}

const LOOKAHEAD = 2;

export class PreviewEngine {
  private gl: WebGL2Backend;
  private pool: SourcePool;
  private graph: RenderGraph | null = null;
  private doc: TimelineDoc | null = null;
  private lastT = 0;
  private lastPlaying = false;
  private raf = 0;
  private htmlCache = new Map<string, { img: HTMLImageElement; ready: boolean; w: number; h: number }>();
  private htmlStripped = new Map<string, string[]>();
  status: EngineStatus = { error: null, failedAssets: [], loading: 0, htmlStripped: [] };

  constructor(
    canvas: HTMLCanvasElement,
    private opts: { resolveUrl: (timelineId: string, assetId: string) => Promise<string | null>; onStatus: (s: EngineStatus) => void },
  ) {
    this.gl = new WebGL2Backend(canvas);
    this.pool = new SourcePool(
      (assetId) => (this.doc ? this.opts.resolveUrl(this.doc.id, assetId) : Promise.resolve(null)),
      () => this.requestRender(),
    );
  }

  setDoc(doc: TimelineDoc): void {
    this.doc = doc;
    const { w, h } = previewSize(doc.canvas.width, doc.canvas.height);
    this.gl.resize(w, h);
    try {
      this.graph = compile(doc);
      this.status.error = null;
    } catch (e) {
      this.graph = null;
      this.status.error = e instanceof TimelineCompileError ? e.message : "时间线无法编译";
    }
    this.render(this.lastT, this.lastPlaying);
  }

  render(t: number, playing: boolean): void {
    this.lastT = t;
    this.lastPlaying = playing;
    const graph = this.graph;
    if (!graph) {
      this.pool.pauseAll();
      this.publish();
      return;
    }
    const frame = evaluate(graph, t);
    const touched = new Set<string>();
    const speedOf = new Map(graph.layers.map((l) => [l.item.id, "speed" in l.item ? (l.item as { speed: number }).speed : 1]));
    const audioByItem = new Map(graph.audio.map((a) => [a.item_id, a]));

    // 可见的视频/图片层：确保元素，视频同步到 source_time，音量取该片段自带音轨增益
    for (const layer of frame.layers) {
      if (layer.kind === "video" && layer.asset_id) {
        const e = this.pool.ensure(layer.item_id, layer.asset_id, "video");
        touched.add(e.key);
        const v = e.el as HTMLVideoElement;
        syncMedia(v, layer.source_time ?? 0, speedOf.get(layer.item_id) ?? 1, playing);
        const a = audioByItem.get(layer.item_id);
        this.setGain(v, a ? audioGainAt(a, t) : 0, playing);
      } else if (layer.kind === "image" && layer.asset_id) {
        touched.add(this.pool.ensure(layer.item_id, layer.asset_id, "image").key);
      }
    }
    // 独立音频片段；隐藏轨上的视频自带音轨也要出声
    for (const a of graph.audio) {
      const gain = audioGainAt(a, t);
      const onScreen = touched.has(a.item_id);
      if (a.origin === "video" && onScreen) continue;
      if (gain <= 0 || !playing) continue;
      const key = a.origin === "audio" ? `a:${a.item_id}` : a.item_id;
      const e = this.pool.ensure(key, a.asset_id, a.origin === "audio" ? "audio" : "video");
      touched.add(key);
      const el = e.el as HTMLAudioElement | HTMLVideoElement;
      syncMedia(el, a.in + (t - a.start) * a.speed, a.speed, true);
      this.setGain(el, gain, true);
    }
    // 预热：2 秒内要出现的视频先建元素（只加载，不播放）
    for (const l of graph.layers) {
      if (l.kind === "video" && l.start > t && l.start < t + LOOKAHEAD && "asset_id" in l.item && l.item.asset_id) {
        this.pool.ensure(l.item.id, l.item.asset_id, "video");
      }
    }
    this.pool.pauseAll(touched);

    this.gl.draw(frame, {
      media: (layer) => this.mediaSource(layer),
      html: (layer, w, h) => this.htmlSource(layer, w, h),
    });
    this.publish(frame.layers);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.pool.dispose();
    this.gl.dispose();
    this.htmlCache.clear();
  }

  /** 素材到位/seek 完成 → 合并到下一帧重画（节流到 rAF） */
  private requestRender(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render(this.lastT, this.lastPlaying);
    });
  }

  private setGain(el: HTMLMediaElement, gain: number, playing: boolean): void {
    const g = Math.max(0, Math.min(1, gain));
    el.volume = g;
    el.muted = !playing || g === 0;
  }

  private mediaSource(layer: FrameLayer): SourceInfo | null {
    if (!layer.asset_id) return null;
    const e = this.pool.get(layer.item_id);
    if (!e || e.state !== "ready") return null;
    if (e.el instanceof HTMLVideoElement) {
      if (e.el.readyState < 2 || !e.el.videoWidth) return null;
      return { src: e.el, w: e.el.videoWidth, h: e.el.videoHeight, dynamic: true };
    }
    if (e.el instanceof HTMLImageElement) {
      if (!e.el.naturalWidth) return null;
      return { src: e.el, w: e.el.naturalWidth, h: e.el.naturalHeight, dynamic: false };
    }
    return null;
  }

  private htmlSource(layer: FrameLayer, w: number, h: number): SourceInfo | null {
    if (!layer.html) return null;
    const san = sanitizeComponent(layer.html.component, layer.html.props);
    if (san.stripped.length) this.htmlStripped.set(layer.item_id, san.stripped);
    const key = `${w}x${h}|${san.html}|${san.css}`;
    let hit = this.htmlCache.get(key);
    if (!hit) {
      const img = new Image();
      hit = { img, ready: false, w, h };
      const entry = hit;
      img.onload = () => {
        entry.ready = true;
        this.requestRender();
      };
      img.onerror = () => {
        this.htmlStripped.set(layer.item_id, [...(this.htmlStripped.get(layer.item_id) ?? []), "render_failed"]);
        this.requestRender();
      };
      img.src = componentToSvg(san, w, h);
      this.htmlCache.set(key, hit);
      if (this.htmlCache.size > 24) this.htmlCache.delete(this.htmlCache.keys().next().value as string);
    }
    return hit.ready ? { src: hit.img, w, h, dynamic: false } : null;
  }

  private publish(visible: FrameLayer[] = []): void {
    const failed = [...this.pool.failedAssets()];
    let loading = 0;
    for (const l of visible) {
      if ((l.kind === "video" || l.kind === "image") && this.pool.get(l.item_id)?.state === "loading") loading++;
    }
    const next: EngineStatus = {
      error: this.status.error,
      failedAssets: failed,
      loading,
      htmlStripped: [...this.htmlStripped.entries()].map(([item_id, what]) => ({ item_id, what })),
    };
    const same = JSON.stringify(next) === JSON.stringify(this.status);
    this.status = next;
    if (!same) this.opts.onStatus(next);
  }
}
