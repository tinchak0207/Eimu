/**
 * 媒体元素池：每个片段一个 <video>/<audio>/<img>（同一素材的两个片段在转场重叠区要取不同的帧，不能共用），
 * 上限 MAX_ENTRIES，超出按最久未用淘汰。解码在浏览器本地，字节来自网关票据直读路由。
 */
export type MediaState = "loading" | "ready" | "error";
export type MediaKind = "video" | "audio" | "image";

export interface MediaEntry {
  key: string;
  assetId: string;
  kind: MediaKind;
  el: HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
  state: MediaState;
  lastUse: number;
}

const MAX_ENTRIES = 10;
/** 播放中允许的音画漂移；超过才 seek（每帧 seek 会卡顿） */
export const DRIFT_SEC = 0.15;

export class SourcePool {
  private entries = new Map<string, MediaEntry>();
  private disposed = false;

  constructor(
    private resolveUrl: (assetId: string) => Promise<string | null>,
    private onChange: () => void,
  ) {}

  ensure(key: string, assetId: string, kind: MediaKind): MediaEntry {
    const hit = this.entries.get(key);
    if (hit && hit.assetId === assetId) {
      hit.lastUse = performance.now();
      return hit;
    }
    if (hit) this.drop(key);
    const el = this.create(kind);
    const entry: MediaEntry = { key, assetId, kind, el, state: "loading", lastUse: performance.now() };
    this.entries.set(key, entry);
    const ready = () => {
      if (entry.state !== "ready") {
        entry.state = "ready";
        this.onChange();
      }
    };
    const fail = () => {
      if (entry.state !== "error") {
        entry.state = "error";
        this.onChange();
      }
    };
    if (el instanceof HTMLImageElement) {
      el.onload = ready;
    } else {
      el.addEventListener("loadeddata", ready);
      el.addEventListener("seeked", () => this.onChange());
    }
    el.onerror = fail;
    void this.resolveUrl(assetId).then((url) => {
      if (this.disposed || this.entries.get(key) !== entry) return;
      if (!url) return fail();
      el.src = url;
    });
    this.evict(key);
    return entry;
  }

  get(key: string): MediaEntry | undefined {
    return this.entries.get(key);
  }

  /** 素材读取失败的 asset_id 集合（给监视器如实提示） */
  failedAssets(): Set<string> {
    const s = new Set<string>();
    for (const e of this.entries.values()) if (e.state === "error") s.add(e.assetId);
    return s;
  }

  pauseAll(except?: Set<string>): void {
    for (const e of this.entries.values()) {
      if (except?.has(e.key)) continue;
      if (!(e.el instanceof HTMLImageElement) && !e.el.paused) e.el.pause();
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const k of [...this.entries.keys()]) this.drop(k);
  }

  private create(kind: MediaKind): MediaEntry["el"] {
    if (kind === "image") {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      return img;
    }
    const el = document.createElement(kind);
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    if (el instanceof HTMLVideoElement) el.playsInline = true;
    el.muted = true; // 到 setGain 才放声
    return el;
  }

  private drop(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    this.entries.delete(key);
    if (!(e.el instanceof HTMLImageElement)) {
      e.el.pause();
      e.el.removeAttribute("src");
      e.el.load();
    } else e.el.removeAttribute("src");
  }

  private evict(keep: string): void {
    if (this.entries.size <= MAX_ENTRIES) return;
    const ranked = [...this.entries.values()].filter((e) => e.key !== keep && (e.el instanceof HTMLImageElement || e.el.paused)).sort((a, b) => a.lastUse - b.lastUse);
    for (const e of ranked) {
      if (this.entries.size <= MAX_ENTRIES) break;
      this.drop(e.key);
    }
  }
}

/** 把媒体元素拉到目标时间：播放中只在漂移超限时 seek，暂停时精确 seek。 */
export function syncMedia(el: HTMLVideoElement | HTMLAudioElement, target: number, rate: number, playing: boolean): void {
  if (el.readyState < 1) return; // 元数据没到，currentTime 设了也无效
  const safe = Math.max(0, Number.isFinite(el.duration) ? Math.min(target, el.duration) : target);
  if (playing) {
    el.playbackRate = Math.max(0.0625, Math.min(16, rate));
    if (Math.abs(el.currentTime - safe) > DRIFT_SEC) el.currentTime = safe;
    if (el.paused) void el.play().catch(() => { /* 未经手势的自动播放被拦：下一次用户手势后恢复 */ });
  } else {
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - safe) > 0.02) el.currentTime = safe;
  }
}
