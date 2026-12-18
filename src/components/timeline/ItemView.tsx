"use client";

import { AlertTriangle, Captions, Film, Image as ImageIcon, Layers, Music, Shapes, SlidersHorizontal, Type, Code2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Item, TimelineDoc, TrackKind } from "@/lib/timeline/core";

const KIND_TONE: Record<Item["type"], string> = {
  video: "bg-ios-blue/[0.16] text-black/80",
  image: "bg-ios-blue/[0.12] text-black/80",
  timeline: "bg-indigo-500/[0.16] text-black/80",
  audio: "bg-emerald-500/[0.18] text-black/80",
  text: "bg-amber-400/[0.24] text-black/80",
  html: "bg-orange-400/[0.20] text-black/80",
  shape: "bg-rose-400/[0.18] text-black/80",
  caption: "bg-sky-400/[0.20] text-black/80",
  adjust: "bg-fuchsia-400/[0.16] text-black/80",
};

const ICONS: Record<Item["type"], typeof Film> = {
  video: Film, image: ImageIcon, timeline: Layers, audio: Music, text: Type, html: Code2, shape: Shapes, caption: Captions, adjust: SlidersHorizontal,
};

export function itemLabel(it: Item, doc: TimelineDoc): string {
  switch (it.type) {
    case "text":
    case "caption":
      return it.text.split("\n")[0] || "（空文字）";
    case "html":
      return "HTML 组件";
    case "shape":
      return "形状";
    case "adjust":
      return "调节";
    default: {
      const a = doc.assets[it.asset_id];
      if (a?.name) return a.name;
      if (a?.source.type === "upload") return a.source.path.split("/").pop() ?? it.asset_id;
      if (a?.source.type === "timeline") return "嵌套时间线";
      return it.asset_id;
    }
  }
}

export function ItemView({
  item,
  doc,
  trackKind,
  left,
  width,
  selected,
  fresh,
  touched,
  ghost,
  dragging,
  onPointerDown,
  onTrimPointerDown,
}: {
  item: Item;
  doc: TimelineDoc;
  trackKind: TrackKind;
  left: number;
  width: number;
  selected: boolean;
  fresh: boolean;
  touched: boolean;
  ghost: boolean;
  dragging: boolean;
  onPointerDown: (e: React.PointerEvent, item: Item) => void;
  onTrimPointerDown: (e: React.PointerEvent, item: Item, edge: "start" | "end") => void;
}) {
  const Icon = ICONS[item.type];
  const unsupported = item.unsupported && item.unsupported.length > 0 ? item.unsupported.join("；") : null;
  return (
    <div
      data-item-id={item.id}
      data-track-kind={trackKind}
      role="button"
      tabIndex={-1}
      aria-label={`${itemLabel(item, doc)}，${item.duration.toFixed(1)} 秒`}
      aria-pressed={selected}
      onPointerDown={ghost ? undefined : (e) => onPointerDown(e, item)}
      className={cn(
        "timeline-item absolute top-1 bottom-1 flex select-none items-center gap-1.5 overflow-hidden rounded-lg px-2 text-ios-caption1 font-medium",
        KIND_TONE[item.type],
        selected && "ring-2 ring-ring",
        fresh && !ghost && "timeline-item-new",
        touched && !ghost && "timeline-item-touched",
        ghost && "timeline-item-ghost",
        dragging && "timeline-item-dragging z-10 opacity-90",
        item.disabled && "opacity-45",
        item.locked ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing",
      )}
      style={{ left, width: Math.max(4, width) }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-black/45" aria-hidden="true" />
      <span className="min-w-0 truncate">{itemLabel(item, doc)}</span>
      {unsupported ? (
        <span title={unsupported} className="absolute right-1 top-1 text-amber-600" aria-label={`预览不支持：${unsupported}`}>
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : null}
      {!item.locked && !ghost ? (
        <>
          <span
            data-trim="start"
            aria-hidden="true"
            onPointerDown={(e) => onTrimPointerDown(e, item, "start")}
            className="absolute inset-y-0 left-0 w-2.5 cursor-ew-resize hover:bg-black/[0.08]"
          />
          <span
            data-trim="end"
            aria-hidden="true"
            onPointerDown={(e) => onTrimPointerDown(e, item, "end")}
            className="absolute inset-y-0 right-0 w-2.5 cursor-ew-resize hover:bg-black/[0.08]"
          />
        </>
      ) : null}
    </div>
  );
}
