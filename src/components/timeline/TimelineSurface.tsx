"use client";

import { Clapperboard } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTimelineWorkspace } from "@/hooks/use-timeline-workspace";
import type { WorkspaceSurfaceApi } from "@/hooks/use-workspace-surface";
import { withUnsupported } from "@/lib/timeline/compile";
import { docDuration, emptyDoc, findItem, round3, TRACK_ACCEPTS, type Item, type TimelineOp } from "@/lib/timeline/core";
import { pushTimelineUiContext } from "@/lib/timeline/ui-context";
import { BTN_PRIMARY_LG } from "@/components/library/library-kit";
import { Monitor } from "./Monitor";
import { TimelinePicker } from "./TimelinePicker";
import { TrackArea, HEAD_W } from "./TrackArea";
import { Transport } from "./Transport";
import "./timeline.css";

const BASE_PPS = 80;

interface ClipEntry { item: Item; trackId: string }
interface ViewMemo { playhead: number; zoom: number; scrollLeft: number; selection: string[] }

/** 切走再切回保持播放头、缩放、滚动与选区（PRD 3.4）：按 timeline_id 存模块级内存（会话内有效）。 */
const VIEW_MEMO = new Map<string, ViewMemo>();

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function TimelineSurface({
  sessionId,
  projectId,
  visible,
  ws,
}: {
  sessionId: string | null;
  projectId: string | null;
  visible: boolean;
  ws: WorkspaceSurfaceApi;
}) {
  const tl = useTimelineWorkspace(sessionId, projectId, visible);
  const { doc: rawDoc } = tl;
  // 服务端读取已回填；这里再算一遍，保证乐观更新与离线文档同样显示「预览不支持」
  const doc = useMemo(() => (rawDoc ? withUnsupported(rawDoc) : null), [rawDoc]);
  const [playhead, setPlayheadState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const clipboardRef = useRef<ClipEntry[]>([]);
  const playheadRef = useRef(0);
  const docIdRef = useRef<string | null>(null);

  // 还没有时间线时照样画出完整的剪辑台（监视器 + 走带 + 标尺 + 空轨道），只是没有内容；不画成一张空白卡。
  const placeholder = useMemo(() => emptyDoc({ id: "tl_placeholder", project_id: "", title: "未命名时间线" }), []);
  const shown = doc ?? placeholder;
  const duration = useMemo(() => (doc ? docDuration(doc) : 0), [doc]);
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const pps = BASE_PPS * zoom;

  const setPlayhead = useCallback((t: number) => {
    const v = Math.max(0, round3(t));
    playheadRef.current = v;
    setPlayheadState(v);
  }, []);

  // 换时间线：存旧、取新的视图状态
  useEffect(() => {
    const prevId = docIdRef.current;
    if (prevId) VIEW_MEMO.set(prevId, { playhead: playheadRef.current, zoom, scrollLeft: scrollRef.current?.scrollLeft ?? 0, selection: [...selection] });
    docIdRef.current = doc?.id ?? null;
    if (!doc) return;
    const m = VIEW_MEMO.get(doc.id);
    setPlaying(false);
    setRange(null);
    setPlayhead(m?.playhead ?? 0);
    setZoom(m?.zoom ?? 1);
    setSelection(new Set(m?.selection ?? []));
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollLeft = m?.scrollLeft ?? 0;
    });
    // 只在时间线身份变化时切换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id]);

  // 删除后选区里可能有不存在的 id
  useEffect(() => {
    if (!doc) return;
    setSelection((s) => {
      const keep = [...s].filter((id) => findItem(doc, id));
      return keep.length === s.size ? s : new Set(keep);
    });
  }, [doc]);

  // 切走：暂停播放（画布不暂停是另一回事，那是 agent 的活）
  useEffect(() => {
    if (!visible) setPlaying(false);
  }, [visible]);

  // 播放时钟：rAF 驱动，t = 上一帧 + dt；到末尾停住
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const next = playheadRef.current + dt;
      if (next >= durationRef.current) {
        setPlayhead(durationRef.current);
        setPlaying(false);
        return;
      }
      setPlayhead(next);
      const sc = scrollRef.current;
      if (sc) {
        const x = HEAD_W + next * pps;
        if (x < sc.scrollLeft + HEAD_W || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = Math.max(0, x - HEAD_W - 80);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, pps, setPlayhead]);

  // 上行摘要：agent 知道人在看哪、选了什么（播放中不推，停下后 400ms 防抖推一次）
  useEffect(() => {
    if (!sessionId || playing) return;
    const timer = window.setTimeout(() => {
      pushTimelineUiContext(sessionId, {
        surface: visible ? "timeline" : "canvas",
        timeline_id: doc?.id ?? null,
        version: doc?.version ?? null,
        playhead,
        selected_item_ids: [...selection],
        range,
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [sessionId, visible, playing, doc?.id, doc?.version, playhead, selection, range]);

  const apply = tl.apply;

  const onSelect = useCallback((ids: string[], additive: boolean) => {
    setSelection((prev) => {
      if (!additive) return new Set(ids);
      const next = new Set(prev);
      for (const id of ids) (next.has(id) ? next.delete(id) : next.add(id));
      return next;
    });
  }, []);

  const split = useCallback(() => {
    if (!doc) return;
    const t = playheadRef.current;
    const ops: TimelineOp[] = [];
    for (const id of selection) {
      const f = findItem(doc, id);
      if (f && !f.item.locked && t > f.item.start + 0.05 && t < f.item.start + f.item.duration - 0.05) ops.push({ op: "split_item", item_id: id, at: t });
    }
    if (ops.length) void apply(ops, "在播放头处分割");
  }, [doc, selection, apply]);

  const removeSelected = useCallback(() => {
    if (!doc || selection.size === 0) return;
    const ops: TimelineOp[] = [...selection].filter((id) => !findItem(doc, id)?.item.locked).map((id) => ({ op: "remove_item", item_id: id }));
    if (ops.length) void apply(ops, "删除片段");
  }, [doc, selection, apply]);

  const copy = useCallback(() => {
    if (!doc) return;
    const out: ClipEntry[] = [];
    for (const id of selection) {
      const f = findItem(doc, id);
      if (f) out.push({ item: JSON.parse(JSON.stringify(f.item)) as Item, trackId: f.track.id });
    }
    if (out.length) clipboardRef.current = out;
  }, [doc, selection]);

  const paste = useCallback(() => {
    if (!doc || clipboardRef.current.length === 0) return;
    const t = playheadRef.current;
    const minStart = Math.min(...clipboardRef.current.map((c) => c.item.start));
    const ops: TimelineOp[] = [];
    for (const c of clipboardRef.current) {
      const track = doc.tracks.find((x) => x.id === c.trackId && !x.locked) ?? doc.tracks.find((x) => !x.locked && TRACK_ACCEPTS[x.kind].includes(c.item.type));
      if (!track) continue;
      const { id: _id, start: _s, unsupported: _u, locked: _l, ...rest } = c.item as Item & Record<string, unknown>;
      void _id; void _s; void _u; void _l;
      const item = { ...rest, duration: c.item.duration, start: round3(t + (c.item.start - minStart)) } as unknown as Extract<TimelineOp, { op: "add_item" }>["item"];
      if (track.kind === "main") {
        const idx = track.items.filter((i) => i.start + i.duration / 2 < t).length;
        ops.push({ op: "add_item", track_id: track.id, item, index: idx });
      } else ops.push({ op: "add_item", track_id: track.id, item });
    }
    if (ops.length) void apply(ops, "粘贴片段");
  }, [doc, apply]);

  useEffect(() => {
    if (!visible) return;
    const h = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.altKey) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === "Space" && !mod) {
        e.preventDefault();
        ws.noteUserOp();
        setPlaying((p) => (!p && playheadRef.current >= durationRef.current - 0.01 ? (setPlayhead(0), true) : !p));
      } else if (!mod && e.key.toLowerCase() === "s") {
        ws.noteUserOp();
        split();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        ws.noteUserOp();
        removeSelected();
      } else if (mod && e.key.toLowerCase() === "c") {
        copy();
      } else if (mod && e.key.toLowerCase() === "v") {
        ws.noteUserOp();
        paste();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        ws.noteUserOp();
        void (e.shiftKey ? tl.redo() : tl.undo());
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void tl.redo();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [visible, ws, split, removeSelected, copy, paste, tl, setPlayhead]);

  const seek = useCallback((t: number) => { setPlayhead(Math.min(t, Math.max(durationRef.current, 0))); setPlaying(false); }, [setPlayhead]);

  return (
    <section aria-label="时间轴" className="lg-card absolute inset-2 flex min-h-0 flex-col overflow-hidden rounded-[1.75rem]">
      {/* 头部：右侧给工作面切换钮留位（它由工作台壳悬浮在右上角，左上角是画布工具条的地盘），左侧时间线标题下拉 */}
      <header className="flex h-14 shrink-0 items-center gap-2 pl-3 pr-[12rem]">
        {doc ? (
          <TimelinePicker
            list={tl.list}
            currentId={tl.currentId}
            title={doc.title}
            badges={ws.state.timelineBadge}
            onSelect={(id) => { ws.selectTimeline(id); tl.select(id); }}
            onCreate={() => void tl.create()}
            onRename={(title) => void apply([{ op: "set_title", title }], "改名")}
            onDelete={(id) => void tl.remove(id)}
          />
        ) : tl.loading ? (
          <span className="px-2 text-ios-subhead text-black/45">正在读取时间线…</span>
        ) : (
          <button type="button" onClick={() => void tl.create()} className="min-h-11 cursor-pointer rounded-full bg-[#30344a] px-5 text-ios-subhead font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
            新建时间线
          </button>
        )}
        {tl.notice ? (
          <button type="button" onClick={tl.dismissNotice} className="ml-auto min-h-11 cursor-pointer truncate rounded-full bg-black/[0.05] px-4 text-ios-footnote text-black/70 hover:bg-black/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
            {tl.notice}
          </button>
        ) : null}
      </header>

      <>
          <div className="relative flex min-h-0 basis-[55%] flex-col">
            <Monitor doc={shown} playhead={playhead} playing={playing && visible} sessionId={sessionId} />
            {!doc && !tl.loading ? (
              <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 text-center text-ios-subhead text-white/70">
                把素材交给助理，画面会出现在这里
              </p>
            ) : null}
          </div>
          <Transport
            playing={playing}
            playhead={playhead}
            duration={duration}
            zoom={zoom}
            onToggle={() => { ws.noteUserOp(); setPlaying((p) => (!p && playheadRef.current >= durationRef.current - 0.01 ? (setPlayhead(0), true) : !p)); }}
            onZoom={setZoom}
          />
          <TrackArea
            doc={shown}
            duration={duration}
            playhead={playhead}
            pps={pps}
            selection={selection}
            range={range}
            change={tl.change}
            scrollRef={scrollRef}
            onSeek={seek}
            onSelect={onSelect}
            onRange={setRange}
            apply={apply}
            onUserOp={ws.noteUserOp}
            setDragging={ws.setDragging}
          />
      </>
    </section>
  );
}
