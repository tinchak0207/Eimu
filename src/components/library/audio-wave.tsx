"use client";

// 音频的「封面」＝这段音频自己的波形（decodeAudioData 求峰值，同一 URL 永远同一张图）。
// 取数复用 lib/openui/artifact-preview 的 loadWaveform（先直连、跨域被拦再走站内同源代理，内存按 URL 缓存）；
// 这里只加两件事：滚入视口才算、同时最多 2 路解码。
// 取不到（跨域＋代理都失败／解码失败）＝画一条平的细线，如实表示「没有波形」，不画假峰值。
import { useEffect, useRef, useState } from "react";
import { loadWaveform } from "@/lib/openui/artifact-preview";
import { cn } from "@/lib/utils";

const MAX_CONCURRENT = 2;
let running = 0;
const waiting: Array<() => void> = [];

function limited(url: string): Promise<number[] | null> {
  return new Promise((resolve) => {
    const start = () => {
      running += 1;
      void loadWaveform(url)
        .catch(() => null)
        .then((v) => {
          running -= 1;
          waiting.shift()?.();
          resolve(v);
        });
    };
    if (running < MAX_CONCURRENT) start();
    else waiting.push(start);
  });
}

type WaveState = { status: "idle" | "loading" } | { status: "ready"; peaks: number[] } | { status: "failed" };

/** 滚入视口后才解码；返回波形状态与要挂在容器上的 ref。 */
export function useAudioWave(url: string | null | undefined) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<WaveState>({ status: "idle" });
  useEffect(() => {
    if (!url) return;
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const go = () => {
      setState({ status: "loading" });
      void limited(url).then((peaks) => {
        if (cancelled) return;
        setState(peaks && peaks.length ? { status: "ready", peaks } : { status: "failed" });
      });
    };
    if (typeof IntersectionObserver === "undefined") {
      go();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          go();
        }
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [url]);
  return { ref, state };
}

/** 波形条；progress(0..1) 之前的部分着深色。 */
export function AudioWave({
  url,
  progress = 0,
  className,
  barClassName,
}: {
  url: string | null | undefined;
  progress?: number;
  className?: string;
  barClassName?: string;
}) {
  const { ref, state } = useAudioWave(url);
  const peaks = state.status === "ready" ? state.peaks : null;
  const n = peaks?.length ?? 48;
  return (
    <div
      ref={ref}
      role="img"
      aria-label={state.status === "failed" ? "音频波形不可用" : "音频波形"}
      className={cn("flex items-center justify-between gap-[2px]", state.status === "loading" && "animate-pulse", className)}
    >
      {Array.from({ length: n }, (_, i) => {
        const v = peaks ? Math.max(0.06, Math.min(1, peaks[i] ?? 0)) : 0.06;
        const played = peaks ? (i + 0.5) / n <= progress : false;
        return (
          <span
            key={i}
            className={cn("w-full min-w-[2px] max-w-[5px] flex-1 rounded-full transition-colors", played ? "bg-ios-purple" : "bg-ios-purple/45", barClassName)}
            style={{ height: `${Math.round(v * 100)}%` }}
          />
        );
      })}
    </div>
  );
}
