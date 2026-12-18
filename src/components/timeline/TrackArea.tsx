"use client";

import { Eye, EyeOff, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { TRACK_ACCEPTS, round3, type Item, type TimelineDoc, type TimelineOp, type Track } from "@/lib/timeline/core";
import type { TimelineChange } from "@/hooks/use-timeline-workspace";
import { ItemView } from "./ItemView";

export const HEAD_W = 96;
const RULER_H = 32;
const MAIN_H = 64;
const ROW_H = 52;
const SNAP_PX = 8;
const DRAG_START_PX = 3;
const MIN_DUR = 0.1;

const rowHeight = (t: Track) => (t.kind === "main" ? MAIN_H : ROW_H);

interface DragState {
  itemId: string;
  trackId: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  active: boolean;
  targetTrackId: string;
  newStart: number;
  index: number | null;
}
interface TrimState { itemId: string; edge: "start" | "end"; startX: number; to: number; active: boolean }
interface Ghost { item: Item; trackId: string; key: string }

function rulerStep(pps: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pps >= 84) return s;
  return 600;
}
function fmt(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(s % 1 === 0 ? 0 : 1).padStart(s % 1 === 0 ? 2 : 4, "0")}`;
}

export function TrackArea({
  doc,
  duration,
  playhead,
  pps,
  selection,
  range,
  change,
  scrollRef,
  onSeek,
  onSelect,
  onRange,
  apply,
  onUserOp,
  setDragging,
}: {
  doc: TimelineDoc;
  duration: number;
  playhead: number;
  pps: number;
  selection: ReadonlySet<string>;
  range: { start: number; end: number } | null;
  change: TimelineChange | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  onSeek: (t: number) => void;
  onSelect: (ids: string[], additive: boolean) => void;
  onRange: (r: { start: number; end: number } | null) => void;
  apply: (ops: TimelineOp[], reason?: string) => Promise<boolean>;
  onUserOp: () => void;
  setDragging: (active: boolean) => void;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [trim, setTrim] = useState<TrimState | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const prevDocRef = useRef(doc);
  const docRef = useRef(doc);
  docRef.current = doc;
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;

  const contentW = Math.max(duration + 12, 30) * pps;
  const tracks = doc.tracks;

  // agent / 人的改动：新增淡入、改动描边闪一次、删除淡出幽灵（PRD 4.4）。bulk 时全部略过，整体交叉淡化。
  useEffect(() => {
    const prev = prevDocRef.current;
    prevDocRef.current = doc;
    if (!change || change.bulk) return;
    setFresh(new Set(change.added));
    setTouched(new Set(change.modified));
    const gs: Ghost[] = [];
    for (const id of change.removed) {
      for (const t of prev.tracks) {
        const it = t.items.find((x) => x.id === id);
        if (it) gs.push({ item: it, trackId: t.id, key: `${change.seq}-${id}` });
      }
    }
    setGhosts(gs);
    const timer = window.setTimeout(() => {
      setFresh(new Set());
      setTouched(new Set());
      setGhosts([]);
    }, 650);
    return () => window.clearTimeout(timer);
    // doc 随 change 一起更新；只在新一次 change 到来时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [change?.seq]);

  const snapTargets = useCallback(
    (excludeId: string): number[] => {
      const out = [0, playheadRef.current, ...doc.markers.map((m) => m.t)];
      for (const t of doc.tracks) for (const it of t.items) if (it.id !== excludeId) out.push(it.start, it.start + it.duration);
      return out;
    },
    [doc],
  );
  const snap = useCallback(
    (t: number, targets: number[]): number => {
      let best = t;
      let bestD = SNAP_PX / pps;
      for (const c of targets) {
        const d = Math.abs(c - t);
        if (d < bestD) {
          best = c;
          bestD = d;
        }
      }
      return best;
    },
    [pps],
  );

  const xToTime = useCallback(
    (clientX: number): number => {
      const el = contentRef.current;
      if (!el) return 0;
      return Math.max(0, (clientX - el.getBoundingClientRect().left) / pps);
    },
    [pps],
  );

  // ── 标尺：点击定位、拖动框选区间 ──
  const onRulerDown = (e: React.PointerEvent) => {
    onUserOp();
    const startT = xToTime(e.clientX);
    const startX = e.clientX;
    onSeek(startT);
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 4) moved = true;
      if (moved) {
        const t = xToTime(ev.clientX);
        onRange({ start: Math.min(startT, t), end: Math.max(startT, t) });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) onRange(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ── 片段拖动 ──
  const rowAt = (clientX: number, clientY: number): string | null => {
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      const id = (el as HTMLElement).dataset?.trackRow;
      if (id) return id;
    }
    return null;
  };

  const onItemDown = (e: React.PointerEvent, item: Item) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).dataset.trim) return;
    e.stopPropagation();
    onUserOp();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    if (!selection.has(item.id) || additive) onSelect([item.id], additive);
    if (item.locked) return;
    const owner = docRef.current.tracks.find((t) => t.items.some((i) => i.id === item.id));
    if (!owner || owner.locked) return;
    const st: DragState = { itemId: item.id, trackId: owner.id, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, active: false, targetTrackId: owner.id, newStart: item.start, index: null };
    setDrag(st);
    let cur = st;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - cur.startX;
      const dy = ev.clientY - cur.startY;
      if (!cur.active && Math.hypot(dx, dy) < DRAG_START_PX) return;
      if (!cur.active) setDragging(true);
      const d = docRef.current;
      const src = d.tracks.find((t) => t.id === cur.trackId)!;
      const it = src.items.find((i) => i.id === cur.itemId)!;
      const hit = rowAt(ev.clientX, ev.clientY);
      const dest = d.tracks.find((t) => t.id === hit);
      const targetTrackId = dest && TRACK_ACCEPTS[dest.kind].includes(it.type) && !dest.locked ? dest.id : src.id;
      const targets = snapTargets(it.id);
      let ns = Math.max(0, it.start + dx / pps);
      const s1 = snap(ns, targets);
      const s2 = snap(ns + it.duration, targets) - it.duration;
      ns = Math.abs(s1 - ns) <= Math.abs(s2 - ns) ? s1 : s2;
      ns = Math.max(0, round3(ns));
      let index: number | null = null;
      const destTrack = d.tracks.find((t) => t.id === targetTrackId)!;
      if (destTrack.kind === "main") {
        const others = destTrack.items.filter((i) => i.id !== it.id);
        const center = ns + it.duration / 2;
        index = others.filter((o) => o.start + o.duration / 2 < center).length;
      }
      cur = { ...cur, dx, dy, active: true, targetTrackId, newStart: ns, index };
      setDrag(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (!cur.active) return;
      setDragging(false);
      const d = docRef.current;
      const src = d.tracks.find((t) => t.id === cur.trackId)!;
      const it = src.items.find((i) => i.id === cur.itemId);
      if (!it) return;
      const dest = d.tracks.find((t) => t.id === cur.targetTrackId)!;
      const op: TimelineOp = { op: "move_item", item_id: it.id };
      if (dest.id !== src.id) op.to_track_id = dest.id;
      if (dest.kind === "main") {
        const before = src.id === dest.id ? src.items.findIndex((i) => i.id === it.id) : -1;
        if (src.id === dest.id && before === cur.index) return;
        op.index = cur.index ?? dest.items.length;
      } else {
        if (src.id === dest.id && Math.abs(cur.newStart - it.start) < 0.001) return;
        op.start = cur.newStart;
      }
      void apply([op], "拖动片段");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ── 片段裁剪 ──
  const onTrimDown = (e: React.PointerEvent, item: Item, edge: "start" | "end") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onUserOp();
    onSelect([item.id], false);
    const startX = e.clientX;
    const base = edge === "start" ? item.start : item.start + item.duration;
    const asset = "asset_id" in item ? docRef.current.assets[item.asset_id] : undefined;
    const speed = "speed" in item && typeof item.speed === "number" ? item.speed : 1;
    const srcIn = "in" in item && typeof item.in === "number" ? item.in : 0;
    const srcDur = asset?.probe?.duration;
    const isMedia = item.type === "video" || item.type === "audio";
    const isMain = docRef.current.tracks.find((t) => t.items.some((i) => i.id === item.id))?.kind === "main";
    const targets = snapTargets(item.id);
    let cur: TrimState = { itemId: item.id, edge, startX, to: base, active: false };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!cur.active && Math.abs(dx) < DRAG_START_PX) return;
      if (!cur.active) setDragging(true);
      let to = snap(base + dx / pps, isMain ? [] : targets);
      if (edge === "start") {
        const lo = isMedia ? item.start - srcIn / speed : 0;
        to = Math.min(item.start + item.duration - MIN_DUR, Math.max(lo, isMain ? to : Math.max(0, to)));
      } else {
        const hi = isMedia && srcDur !== undefined ? item.start + (srcDur - srcIn) / speed : Infinity;
        to = Math.max(item.start + MIN_DUR, Math.min(hi, to));
      }
      cur = { ...cur, to: round3(to), active: true };
      setTrim(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setTrim(null);
      if (!cur.active) return;
      setDragging(false);
      if (Math.abs(cur.to - base) < 0.001) return;
      void apply([{ op: "trim_item", item_id: item.id, edge, to: cur.to }], "裁剪片段");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const setTrackFlag = (t: Track, flag: "muted" | "hidden") => {
    onUserOp();
    void apply([{ op: "set_track", track_id: t.id, [flag]: !t[flag] }], flag === "muted" ? "切换静音" : "切换显示");
  };

  const ticks = useMemo(() => {
    const step = rulerStep(pps);
    const out: number[] = [];
    for (let t = 0; t * pps <= contentW; t += step) out.push(t);
    return out;
  }, [pps, contentW]);

  const dropIndicator = useMemo(() => {
    if (!drag?.active || drag.index === null) return null;
    const dest = tracks.find((t) => t.id === drag.targetTrackId);
    if (!dest || dest.kind !== "main") return null;
    const others = dest.items.filter((i) => i.id !== drag.itemId);
    const t = drag.index >= others.length ? (others.length ? others[others.length - 1].start + others[others.length - 1].duration : 0) : others[drag.index].start;
    return { trackId: dest.id, x: t * pps };
  }, [drag, tracks, pps]);

  return (
    <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto overscroll-contain" onPointerDown={() => onSelect([], false)}>
      <div key={change?.bulk ? change.seq : "steady"} className={cn("relative", change?.bulk && "timeline-tracks-bulk")} style={{ width: HEAD_W + contentW, minWidth: "100%" }}>
        {/* 标尺 */}
        <div className="sticky top-0 z-20 flex bg-white/[0.96] backdrop-blur-xl" style={{ height: RULER_H }}>
          <div className="sticky left-0 z-30 shrink-0 bg-white/[0.96]" style={{ width: HEAD_W }} />
          <div ref={contentRef} className="relative shrink-0 cursor-text" style={{ width: contentW }} onPointerDown={(e) => { e.stopPropagation(); onRulerDown(e); }}>
            {ticks.map((t) => (
              <div key={t} className="pointer-events-none absolute bottom-0 top-0" style={{ left: t * pps }}>
                <span className="absolute bottom-0 h-2 w-px bg-black/20" />
                <span className="absolute left-1.5 top-1.5 text-ios-caption2 tabular-nums text-black/45">{fmt(t)}</span>
              </div>
            ))}
            {doc.markers.map((m) => (
              <span key={m.id} title={m.label} className="pointer-events-none absolute bottom-0 h-3 w-0.5 rounded-full bg-amber-500" style={{ left: m.t * pps }} />
            ))}
            {range ? <div className="pointer-events-none absolute inset-y-0 bg-ios-blue/[0.16]" style={{ left: range.start * pps, width: Math.max(2, (range.end - range.start) * pps) }} /> : null}
          </div>
        </div>

        {/* 轨道 */}
        {tracks.map((track) => (
          <div key={track.id} className="relative flex" style={{ height: rowHeight(track) }}>
            <div className="sticky left-0 z-10 flex shrink-0 items-center justify-end bg-white/[0.96]" style={{ width: HEAD_W }}>
              {track.kind !== "audio" ? (
                <button type="button" aria-label={track.hidden ? "显示轨道" : "隐藏轨道"} aria-pressed={!!track.hidden} onClick={() => setTrackFlag(track, "hidden")} className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                  {track.hidden ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                </button>
              ) : null}
              {track.kind === "audio" || track.kind === "main" ? (
                <button type="button" aria-label={track.muted ? "取消静音" : "静音轨道"} aria-pressed={!!track.muted} onClick={() => setTrackFlag(track, "muted")} className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                  {track.muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
                </button>
              ) : null}
            </div>
            <div
              data-track-row={track.id}
              className={cn("relative shrink-0 bg-black/[0.035]", track.kind === "main" && "bg-black/[0.055]", track.hidden && "opacity-45")}
              style={{ width: contentW }}
            >
              {track.items.map((it) => {
                const isDrag = drag?.active && drag.itemId === it.id;
                const isTrim = trim?.active && trim.itemId === it.id;
                let left = it.start * pps;
                let width = it.duration * pps;
                if (isTrim && trim) {
                  if (trim.edge === "start") {
                    const nl = track.kind === "main" ? left : trim.to * pps;
                    width = track.kind === "main" ? (it.start + it.duration - trim.to) * pps : (it.start + it.duration - trim.to) * pps;
                    left = nl;
                  } else width = (trim.to - it.start) * pps;
                }
                if (isDrag && drag && track.kind !== "main") left = drag.newStart * pps;
                if (isDrag && drag && track.kind === "main") left = it.start * pps + drag.dx;
                const view = (
                  <ItemView
                    key={it.id}
                    item={it}
                    doc={doc}
                    trackKind={track.kind}
                    left={left}
                    width={width}
                    selected={selection.has(it.id)}
                    fresh={fresh.has(it.id)}
                    touched={touched.has(it.id)}
                    ghost={false}
                    dragging={!!isDrag || !!isTrim}
                    onPointerDown={onItemDown}
                    onTrimPointerDown={onTrimDown}
                  />
                );
                return isDrag && drag && drag.dy !== 0 ? (
                  <div key={it.id} className="contents" style={{ transform: `translateY(${drag.dy}px)` }}>{view}</div>
                ) : view;
              })}
              {ghosts.filter((g) => g.trackId === track.id).map((g) => (
                <ItemView key={g.key} item={g.item} doc={doc} trackKind={track.kind} left={g.item.start * pps} width={g.item.duration * pps} selected={false} fresh={false} touched={false} ghost dragging={false} onPointerDown={() => {}} onTrimPointerDown={() => {}} />
              ))}
              {dropIndicator?.trackId === track.id ? <span className="pointer-events-none absolute inset-y-1 z-20 w-0.5 rounded-full bg-ios-blue" style={{ left: dropIndicator.x }} aria-hidden="true" /> : null}
              {track.items.length === 0 ? <span className="pointer-events-none absolute inset-0 flex items-center pl-3 text-ios-caption1 text-black/30">{track.kind === "main" ? "把素材交给助理，片段会出现在这里" : ""}</span> : null}
            </div>
          </div>
        ))}

        {/* 播放头 */}
        <div className="pointer-events-none absolute bottom-0 top-0 z-20" style={{ left: HEAD_W + playhead * pps }} aria-hidden="true">
          <span className="absolute -left-[5px] top-0 h-3 w-[11px] rounded-b-md bg-destructive" />
          <span className="absolute inset-y-0 -left-px w-0.5 bg-destructive" />
        </div>
      </div>
    </div>
  );
}
