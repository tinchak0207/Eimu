"use client";

import { Pause, Play } from "lucide-react";

function timecode(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

/** 走带条：只有播放/暂停、时间码、缩放三样（PRD 4.1）。 */
export function Transport({
  playing,
  playhead,
  duration,
  zoom,
  onToggle,
  onZoom,
}: {
  playing: boolean;
  playhead: number;
  duration: number;
  zoom: number;
  onToggle: () => void;
  onZoom: (z: number) => void;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-3 px-3">
      <button
        type="button"
        aria-label={playing ? "暂停" : "播放"}
        onClick={onToggle}
        className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[#2d3142] text-white transition-all hover:bg-[#272b39] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="ml-0.5 h-4 w-4" aria-hidden="true" />}
      </button>
      <p className="whitespace-nowrap text-ios-subhead tabular-nums text-black/80" aria-label="播放位置">
        {timecode(playhead)} <span className="text-black/35">/ {timecode(duration)}</span>
      </p>
      <label className="ml-auto flex items-center gap-2 text-ios-footnote text-black/45">
        <span className="hidden whitespace-nowrap sm:inline">缩放</span>
        <input
          type="range"
          min={0.25}
          max={6}
          step={0.05}
          value={zoom}
          onChange={(e) => onZoom(Number(e.target.value))}
          aria-label="时间轴缩放"
          className="h-11 w-24 cursor-pointer accent-[#2d3142] sm:w-32"
        />
      </label>
    </div>
  );
}
