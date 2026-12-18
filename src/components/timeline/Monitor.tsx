"use client";

import { useEffect, useRef, useState } from "react";
import type { TimelineDoc } from "@/lib/timeline/core";
import { PreviewEngine, type EngineStatus } from "@/lib/timeline/engine/preview-engine";
import { timelineMediaUrl } from "@/lib/timeline/engine/media-url";

const EMPTY: EngineStatus = { error: null, failedAssets: [], loading: 0, htmlStripped: [] };

/**
 * 监视器：WebGL2 预览。画面只由 (doc, playhead) 决定；素材读不到就如实提示，不画黑块冒充成功。
 */
export function Monitor({ doc, playhead, playing, sessionId }: { doc: TimelineDoc; playhead: number; playing: boolean; sessionId: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<PreviewEngine | null>(null);
  const timeRef = useRef({ playhead, playing });
  timeRef.current = { playhead, playing };
  const [status, setStatus] = useState<EngineStatus>(EMPTY);
  const [fatal, setFatal] = useState<string | null>(null);
  const sidRef = useRef(sessionId);
  sidRef.current = sessionId;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof VideoDecoder === "undefined" && !document.createElement("video").canPlayType) {
      setFatal("剪辑需要 Chrome 或 Edge");
      return;
    }
    try {
      engineRef.current = new PreviewEngine(canvas, {
        resolveUrl: (tid, aid) => (sidRef.current ? timelineMediaUrl(sidRef.current, tid, aid) : Promise.resolve(null)),
        onStatus: setStatus,
      });
    } catch {
      setFatal("这台设备的浏览器不支持 WebGL2，无法预览");
      return;
    }
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setDoc(doc);
  }, [doc]);

  useEffect(() => {
    engineRef.current?.render(playhead, playing);
  }, [playhead, playing]);

  const notice = fatal ?? status.error ?? (status.failedAssets.length ? `有 ${status.failedAssets.length} 个素材读不到，对应画面暂不显示` : status.htmlStripped.length ? "有组件含不允许的内容，已被忽略" : null);
  return (
    <div className="relative min-h-0 flex-1 px-3 py-2">
      <div className="relative h-full w-full">
        {/* object-contain：画幅比例由 canvas 自身保持，窄屏不会被拉伸；letterbox 区域保持透明 */}
        <canvas ref={canvasRef} aria-label="预览画面" className="h-full w-full object-contain" />
        {status.loading > 0 && !fatal ? <p className="absolute left-3 top-3 rounded-full bg-black/55 px-3 py-1 text-ios-caption1 text-white/90">素材加载中…</p> : null}
        {notice ? <p className="absolute inset-x-3 bottom-3 rounded-xl bg-black/60 px-3 py-2 text-center text-ios-footnote text-white/90">{notice}</p> : null}
      </div>
    </div>
  );
}
