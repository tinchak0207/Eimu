"use client";

// 「对话历史」工作面（PRD §3.3）：先预览、再决定——接管继续聊 / 从任意一轮分叉 / 作为上下文引用。
// 列表盲点覆盖当前聊天窗的旧行为在这里废除：点行只在右侧展开预览，左边对话不动。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, GitBranch, MessageSquareQuote, MessageSquare, MoreHorizontal, Pin, Plus, X } from "lucide-react";
import { deleteAgentSession, fetchAgentSessionMessages, listAgentSessions, type AgentSessionSummary } from "@/lib/agent/agent-chat-client";
import { normalizeOpenCodeMessages } from "@/lib/agent/agent-chat-history-normalize";
import type { OpenCodeMessage } from "@/lib/agent/agent-chat-types/types-agent";
import { parseUserAttachmentBlock } from "@/components/agent-chat/AgentAttachmentCards";
import { formatSessionRelativeTime } from "@/components/agent-chat/AgentSessionList";
import { extractAssetRefs, refFromSession, type AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { fetchSessionMeta, forkAgentSession, patchSessionMetaRemote, type SessionMetaMap } from "@/lib/library/library-client";
import { addLibraryRef, closeLibrary, getLibraryBridge, showLibraryToast, toggleLibraryRef } from "@/lib/library/library-store";
import { useLibraryRefIds, useLibraryViewReady } from "@/hooks/use-library";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { cn } from "@/lib/utils";
import { bringIntoChat } from "./library-actions";
import { beginAssetDrag, endAssetDrag, FLY_SOURCE_ATTR } from "@/lib/library/asset-drag";
import { useLibraryState } from "@/hooks/use-library";
import { ConfirmDeleteSheet, MediaThumb, PRIMARY_BTN, SOFT_BTN, SpecularEdge, StatusLine } from "./library-ui";
import { BTN_PRIMARY_LG, BTN_SOFT_LG, EmptyBlock, HeaderTools, LibIconButton, LibSearch, PickCircle, useDetailHeader, useLibraryChrome } from "./library-kit";

interface Row {
  id: string;
  title: string;
  pinned: boolean;
  ts: number;
  status?: "running" | "waiting" | "idle";
  raw: AgentSessionSummary;
}

function buildRows(list: AgentSessionSummary[], meta: SessionMetaMap): Row[] {
  const rows = list.map((s): Row => {
    const m = meta[s.session_id];
    const ts = (s.last_activity_at || s.updated_at || s.created_at) * (s.updated_at > 1e12 ? 1 : 1000);
    return {
      id: s.session_id,
      title: toSimplified(m?.title ?? (s.title && s.title.trim() ? s.title.trim() : "未命名对话")),
      pinned: m?.pinned === true,
      ts,
      status: s.status,
      raw: s,
    };
  });
  return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts);
}

interface Bubble {
  key: string;
  role: "user" | "assistant";
  text: string;
  /** opencode 消息 id（user 气泡用来算分叉边界）。 */
  messageId?: string;
  /** 分叉边界：下一条 user 消息的 id（opencode fork 是「不含该条」）；末轮为 undefined＝整段复制。 */
  forkBoundary?: string | undefined;
  turnNo?: number;
}

function partsText(msg: OpenCodeMessage): string {
  const out: string[] = [];
  for (const p of msg.parts ?? []) {
    const part = p as { type?: string; text?: string; synthetic?: boolean; metadata?: { gateway?: { source?: string } } };
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    const src = part.metadata?.gateway?.source;
    if (src === "system-injection" || (part.synthetic === true && src !== "user-original")) continue;
    if (part.text.trim()) out.push(part.text);
  }
  return out.join("\n");
}

function buildBubbles(messages: OpenCodeMessage[]): Bubble[] {
  // 一趟倒扫算出「下一条 user 消息 id」，避免对每条 user 再 find 一遍（O(n²)）。
  const nextUserId: Array<string | undefined> = new Array(messages.length);
  let upcoming: string | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    nextUserId[i] = upcoming;
    if (messages[i].info?.role === "user") upcoming = messages[i].info?.id;
  }
  const bubbles: Bubble[] = [];
  let turn = 0;
  messages.forEach((m, i) => {
    const role = m.info?.role;
    if (role !== "user" && role !== "assistant") return;
    let text = partsText(m);
    if (role === "user") text = parseUserAttachmentBlock(extractAssetRefs(text).text).cleanText;
    if (!text.trim()) return;
    if (role === "user") {
      turn += 1;
      bubbles.push({
        key: m.info?.id ?? `u${i}`,
        role,
        text,
        turnNo: turn,
        ...(m.info?.id ? { messageId: m.info.id } : {}),
        forkBoundary: nextUserId[i],
      });
    } else {
      const last = bubbles[bubbles.length - 1];
      if (last?.role === "assistant") last.text += `\n${text}`;
      else bubbles.push({ key: m.info?.id ?? `a${i}`, role, text });
    }
  });
  return bubbles;
}

function dayBucket(ts: number, now = Date.now()): string {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const day = 86_400_000;
  if (ts >= today) return "今天";
  if (ts >= today - day) return "昨天";
  if (ts >= today - 6 * day) return "本周";
  return "更早";
}

/** 对话列表的「先给旧的、后台刷新」缓存（按账号隔离；切号即作废）。进面板第一帧就有内容，不再等网关往返。 */
let listCache: { owner: number | string; list: AgentSessionSummary[]; meta: SessionMetaMap } | null = null;
/** 预览的消息缓存（最近 12 场）：再点开同一场＝瞬开，同时后台重取校准。 */
const previewCache = new Map<string, { owner: number | string; bubbles: Bubble[]; media: SessionMediaItem[] }>();
function rememberPreview(key: string, v: { owner: number | string; bubbles: Bubble[]; media: SessionMediaItem[] }) {
  previewCache.delete(key);
  previewCache.set(key, v);
  while (previewCache.size > 12) previewCache.delete(previewCache.keys().next().value as string);
}

export function SessionsView({ pickerMode, localAttachCount }: { pickerMode: boolean; localAttachCount: number }) {
  const { wide } = useLibraryChrome();
  const owner = useLibraryState().ownerId ?? "anon";
  const warm = listCache && listCache.owner === owner ? listCache : null;
  const [rows, setRows] = useState<Row[] | null>(() => (warm ? buildRows(warm.list, warm.meta) : null));
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<Row | null>(null);
  const pickedIds = useLibraryRefIds("session:");
  const metaRef = useRef<SessionMetaMap>(warm?.meta ?? {});
  const listRef = useRef<AgentSessionSummary[]>(warm?.list ?? []);
  const activeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (e: PointerEvent) => {
      if (activeMenuRef.current && activeMenuRef.current.contains(e.target as Node)) return;
      setMenuFor(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenuFor(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuFor]);

  const load = useCallback(async () => {
    setError(null);
    setLoaded(false);
    try {
      const [list, meta] = await Promise.all([listAgentSessions(), fetchSessionMeta()]);
      listRef.current = list;
      metaRef.current = meta;
      listCache = { owner, list, meta };
      setRows(buildRows(list, meta));
      setLoaded(true);
    } catch (e) {
      // 已有缓存内容就静默保留，只有「一帧内容都没有」才报错
      if (!listCache || listCache.owner !== owner) setError(e instanceof Error ? e.message : "对话列表加载失败");
    }
  }, [owner]);
  useEffect(() => {
    void load();
  }, [load]);

  useLibraryViewReady("open_conversations", "chat", loaded && !error && rows !== null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!onlyPinned || r.pinned) && (!q || r.title.toLowerCase().includes(q)));
  }, [rows, query, onlyPinned]);

  const sections = useMemo(() => {
    const out: Array<{ label: string; rows: Row[] }> = [];
    const pinned = shown.filter((r) => r.pinned);
    if (pinned.length) out.push({ label: "置顶", rows: pinned });
    for (const r of shown.filter((x) => !x.pinned)) {
      const label = dayBucket(r.ts);
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(r);
      else out.push({ label, rows: [r] });
    }
    return out;
  }, [shown]);

  async function patch(id: string, p: { title?: string; pinned?: boolean }) {
    try {
      metaRef.current = await patchSessionMetaRemote(id, p);
      setRows(buildRows(listRef.current, metaRef.current));
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "没改成，原样保留");
    }
  }
  async function del(r: Row) {
    setConfirmDel(null);
    try {
      await deleteAgentSession(r.id);
      listRef.current = listRef.current.filter((s) => s.session_id !== r.id);
      setRows(buildRows(listRef.current, metaRef.current));
      if (preview?.id === r.id) setPreview(null);
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "删除失败，对话原样保留");
    }
  }

  // 窄面板：列表 ↔ 预览整页切换（返回在面板头）；宽面板：左列表右预览，永不整页切走。
  if (preview && !pickerMode && !wide) {
    return <SessionPreview row={preview} onBack={() => setPreview(null)} embedded={false} />;
  }

  const list = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <HeaderTools inlineClassName="shrink-0 px-4 pb-2">
        <LibSearch value={query} onChange={setQuery} placeholder="搜索对话标题" label="搜索对话" />
        <LibIconButton label={onlyPinned ? "显示全部对话" : "只看置顶"} active={onlyPinned} onClick={() => setOnlyPinned((v) => !v)}>
          <Pin className="h-5 w-5" aria-hidden="true" />
        </LibIconButton>
      </HeaderTools>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-6">
        <StatusLine loading={rows === null && !error} error={error} onRetry={() => void load()} />
        {rows && shown.length === 0 ? <EmptyBlock title={rows.length ? "没有匹配的对话" : "还没有对话"} hint={rows.length ? "换个关键词再找找" : "在左侧开始第一场对话"} /> : null}
        {sections.map((sec) => (
          <section key={sec.label} aria-label={sec.label}>
            <h2 className="px-3 pb-1.5 pt-4 text-ios-subhead font-semibold text-black/45">{sec.label}</h2>
            <ul className="flex flex-col gap-0.5">
              {sec.rows.map((r) => {
                const picked = pickedIds.has(`session:${r.id}`);
                const active = wide && preview?.id === r.id && !pickerMode;
                return (
                  <li key={r.id} className="group relative">
                    {renaming?.id === r.id ? (
                      <input
                        autoFocus
                        value={renaming.value}
                        onChange={(e) => setRenaming({ id: r.id, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            void patch(r.id, { title: renaming.value });
                            setRenaming(null);
                          } else if (e.key === "Escape") {
                            e.stopPropagation();
                            setRenaming(null);
                          }
                        }}
                        onBlur={() => setRenaming(null)}
                        aria-label="重命名对话"
                        className="h-[3.25rem] w-full rounded-[14px] bg-black/[0.05] px-3 text-base outline-none ring-2 ring-ios-blue/35"
                      />
                    ) : (
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        draggable
                        onDragStart={(e) => beginAssetDrag(e, refFromSession({ id: r.id, title: r.title }))}
                        onDragEnd={endAssetDrag}
                        onClick={() => (pickerMode ? toggleLibraryRef(refFromSession({ id: r.id, title: r.title }), localAttachCount) : setPreview(r))}
                        className={cn(
                          "flex min-h-[3.25rem] w-full cursor-pointer touch-manipulation items-center gap-3 rounded-[14px] px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                          pickerMode ? "pr-3" : "pr-12",
                          active ? "bg-black/[0.06]" : "hover:bg-black/[0.04] active:bg-black/[0.07]",
                        )}
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                          {pickerMode ? (
                            <PickCircle picked={picked} />
                          ) : r.status === "running" ? (
                            <span className="h-2 w-2 animate-pulse rounded-full bg-ios-blue" aria-label="运行中" />
                          ) : r.status === "waiting" ? (
                            <span className="h-2 w-2 rounded-full bg-ios-orange" aria-label="等待中" />
                          ) : r.pinned ? (
                            <Pin className="h-4 w-4 text-ios-blue" aria-label="已置顶" />
                          ) : (
                            <MessageSquare className="h-4 w-4 text-black/30" aria-hidden="true" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ios-subhead font-medium text-black/85">{r.title}</span>
                          <span className="block truncate text-ios-footnote text-black/45">{formatSessionRelativeTime(r.ts)}</span>
                        </span>
                      </button>
                    )}
                    {!pickerMode && renaming?.id !== r.id ? (
                      <div ref={menuFor === r.id ? activeMenuRef : undefined}>
                        <button
                          type="button"
                          aria-label="更多操作"
                          aria-expanded={menuFor === r.id}
                          onClick={() => setMenuFor(menuFor === r.id ? null : r.id)}
                          className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-black/40 transition-colors hover:bg-black/[0.07] hover:text-black/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                        </button>
                        {menuFor === r.id ? (
                          <div className="lg-sheet animate-lg-appear absolute right-2 top-11 z-20 w-40 overflow-hidden rounded-[16px] p-1" role="menu">
                            <SpecularEdge />
                            <MenuItem onClick={() => { setMenuFor(null); setRenaming({ id: r.id, value: r.title }); }}>重命名</MenuItem>
                            <MenuItem onClick={() => { setMenuFor(null); void patch(r.id, { pinned: !r.pinned }); }}>{r.pinned ? "取消置顶" : "置顶"}</MenuItem>
                            <MenuItem danger onClick={() => { setMenuFor(null); setConfirmDel(r); }}>删除</MenuItem>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      {wide && !pickerMode ? (
        <>
          <div className="flex min-h-0 w-[19rem] shrink-0 flex-col border-r border-black/[0.05]">{list}</div>
          {preview ? (
            <SessionPreview key={preview.id} row={preview} onBack={() => setPreview(null)} embedded />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <MessageSquare className="h-8 w-8 text-black/20" aria-hidden="true" />
              <p className="text-ios-subhead text-black/45">选一场对话，在这里预览</p>
            </div>
          )}
        </>
      ) : (
        list
      )}
      {confirmDel ? (
        <ConfirmDeleteSheet
          title={`删除「${confirmDel.title}」？`}
          description="对话与其上下文会一并删除，不可恢复。"
          onCancel={() => setConfirmDel(null)}
          onConfirm={() => void del(confirmDel)}
        />
      ) : null}
    </div>
  );
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={cn("flex min-h-11 w-full cursor-pointer items-center rounded-[10px] px-3 text-left text-ios-subhead transition-colors hover:bg-black/[0.06]", danger ? "text-ios-red" : "text-black/85")}>
      {children}
    </button>
  );
}

interface SessionMediaItem {
  url: string;
  kind: "image" | "video" | "audio";
  id: string;
}

interface TurnGroup {
  user: Bubble;
  turnNo: number;
  assistants: Bubble[];
}

function groupTurns(bubbles: Bubble[]): { leading: Bubble[]; turns: TurnGroup[] } {
  const leading: Bubble[] = [];
  const turns: TurnGroup[] = [];
  for (const b of bubbles) {
    if (b.role === "user") {
      turns.push({ user: b, turnNo: b.turnNo ?? turns.length + 1, assistants: [] });
    } else if (turns.length === 0) {
      leading.push(b);
    } else {
      turns[turns.length - 1].assistants.push(b);
    }
  }
  return { leading, turns };
}

function sessionMediaRef(row: Row, m: SessionMediaItem, idx: number): AgentAssetRefPayload {
  return {
    refId: `session-media:${row.id}:${m.id}`,
    kind: "asset_item",
    title: `${row.title} · 成品 ${idx + 1}`,
    contextMode: "full",
    url: m.url,
    mediaType: m.kind,
    sourceSessionId: row.id,
  };
}

function SessionPreview({ row, onBack, embedded }: { row: Row; onBack: () => void; embedded: boolean }) {
  const owner = useLibraryState().ownerId ?? "anon";
  const cached = previewCache.get(row.id);
  const [state, setState] = useState<{ bubbles: Bubble[]; media: SessionMediaItem[] } | null>(cached && cached.owner === owner ? cached : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [previewMedia, setPreviewMedia] = useState<{ item: SessionMediaItem; idx: number } | null>(null);
  useDetailHeader(embedded ? null : { title: row.title, onBack });

  useEffect(() => {
    if (!previewMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPreviewMedia(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [previewMedia]);

  // 切到另一场时 row.id 变：旧请求回来要丢掉（否则快速连点会让慢的旧响应盖掉新的）。
  const currentId = useRef(row.id);
  currentId.current = row.id;
  const load = useCallback(async () => {
    const id = row.id;
    setError(null);
    try {
      const res = await fetchAgentSessionMessages(id);
      if (currentId.current !== id) return;
      const items = normalizeOpenCodeMessages(res.messages).items;
      const media = items.flatMap((it) =>
        it.kind === "image" || it.kind === "video" || it.kind === "audio"
          ? [{ url: (it as { url: string }).url, kind: it.kind, id: it.id }]
          : [],
      );
      const next = { bubbles: buildBubbles(res.messages), media };
      rememberPreview(id, { owner, ...next });
      setState(next);
    } catch (e) {
      if (currentId.current === id && !previewCache.has(id)) setError(e instanceof Error ? e.message : "对话读取失败");
    }
  }, [row.id, owner]);
  useEffect(() => {
    const hit = previewCache.get(row.id);
    setState(hit && hit.owner === owner ? hit : null);
    void load();
  }, [load, row.id, owner]);

  async function takeOver() {
    const bridge = getLibraryBridge();
    if (!bridge) return showLibraryToast("对话还没准备好，稍后再试。");
    setBusy("take");
    const ok = await bridge.switchSession(row.id);
    setBusy(null);
    if (ok) closeLibrary();
    else showLibraryToast("没能切换到这场对话，当前对话原样保留。");
  }
  async function fork(b: Bubble) {
    const bridge = getLibraryBridge();
    if (!bridge) return showLibraryToast("对话还没准备好，稍后再试。");
    setBusy(b.key);
    try {
      const newId = await forkAgentSession(row.id, b.forkBoundary);
      const ok = await bridge.switchSession(newId);
      if (ok) {
        closeLibrary();
        showLibraryToast(`已从第 ${b.turnNo} 轮分叉出新对话，原对话完整保留`);
      } else showLibraryToast("分叉已创建，但切换失败；在对话历史里可以找到它。");
    } catch (e) {
      showLibraryToast(e instanceof Error ? `分叉失败：${e.message}` : "分叉失败，原对话与当前输入原样保留");
    } finally {
      setBusy(null);
    }
  }

  const grouped = useMemo(() => (state ? groupTurns(state.bubbles) : null), [state]);

  const actions = (
    <div className={cn("flex gap-2", embedded ? "shrink-0" : "flex-col")}>
      <button type="button" className={embedded ? cn(PRIMARY_BTN, "h-11 px-5") : BTN_PRIMARY_LG} disabled={busy !== null} onClick={() => void takeOver()}>
        接管继续聊
      </button>
      <button
        type="button"
        className={embedded ? cn(SOFT_BTN, "h-11 px-4") : cn(BTN_SOFT_LG, "w-full flex-none")}
        onClick={() => {
          addLibraryRef(refFromSession({ id: row.id, title: row.title }));
          showLibraryToast("已作为上下文引用挂入输入框");
        }}
      >
        <MessageSquareQuote className="h-4 w-4" aria-hidden="true" />
        作为上下文引用
      </button>
    </div>
  );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {embedded ? (
        <div className="flex shrink-0 flex-col gap-2.5 px-5 pb-3">
          <p className="truncate text-[1.25rem] font-semibold leading-tight tracking-[-0.01em] text-black/90">{row.title}</p>
          {actions}
        </div>
      ) : null}
      {state && state.media.length > 0 ? (
        <div className="shrink-0 px-4 pb-2 sm:px-5" aria-label="本场成品产出条">
          <p className="pb-1.5 text-ios-subhead font-semibold text-black/45">本场成品 · {state.media.length}</p>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 sm:-mx-5 sm:px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {state.media.slice(0, 24).map((m, idx) => (
              <div
                key={m.id}
                role="button"
                tabIndex={0}
                onClick={() => setPreviewMedia({ item: m, idx })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setPreviewMedia({ item: m, idx });
                  }
                }}
                aria-label={`预览本场成品 ${idx + 1}`}
                {...{ [FLY_SOURCE_ATTR]: "" }}
                draggable
                onDragStart={(e) => beginAssetDrag(e, sessionMediaRef(row, m, idx))}
                onDragEnd={endAssetDrag}
                className="group relative h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-[12px] bg-black/[0.05] transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              >
                <MediaThumb url={m.url} mediaType={m.kind} className="h-full w-full rounded-none bg-transparent" />
                <button
                  type="button"
                  aria-label={`带入本场成品 ${idx + 1} 到对话`}
                  onClick={(e) => {
                    e.stopPropagation();
                    bringIntoChat(sessionMediaRef(row, m, idx));
                  }}
                  className="absolute inset-x-0 bottom-0 hidden h-6 cursor-pointer items-center justify-center bg-black/55 text-ios-caption1 font-medium text-white opacity-0 transition-opacity focus:opacity-100 focus:outline-none group-hover:opacity-100 md:flex"
                >
                  <Plus className="mr-0.5 h-3 w-3" aria-hidden="true" />带入
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-5">
        <StatusLine loading={!state && !error} error={error} onRetry={() => void load()} />
        {state && state.bubbles.length === 0 ? <EmptyBlock title="这场对话还没有内容" /> : null}
        <div className="flex flex-col gap-2.5">
          {grouped?.leading.map((b) => (
            <div key={b.key} className="flex flex-col items-start">
              <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[18px] bg-black/[0.05] px-3.5 py-2.5 text-ios-subhead text-black/85">
                {b.text.length > 1200 ? `${b.text.slice(0, 1200)}…` : b.text}
              </div>
            </div>
          ))}
          {grouped?.turns.map((t) => (
            <div key={t.user.key} className="flex flex-col gap-2 pt-3">
              <p className="text-center text-ios-footnote tabular-nums text-black/35">第 {t.turnNo} 轮</p>
              <div className="flex flex-col items-end">
                <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[18px] bg-ios-blue/[0.10] px-3.5 py-2.5 text-ios-subhead text-black/90">
                  {t.user.text.length > 1200 ? `${t.user.text.slice(0, 1200)}…` : t.user.text}
                </div>
              </div>
              {t.assistants.map((a) => (
                <div key={a.key} className="flex flex-col items-start">
                  <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[18px] bg-black/[0.05] px-3.5 py-2.5 text-ios-subhead text-black/85">
                    {a.text.length > 1200 ? `${a.text.slice(0, 1200)}…` : a.text}
                  </div>
                </div>
              ))}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void fork(t.user)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full px-3 text-ios-footnote font-medium text-black/50 transition-colors hover:bg-black/[0.05] hover:text-ios-blue focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
                >
                  <GitBranch className="h-4 w-4" aria-hidden="true" />
                  {busy === t.user.key ? "分叉中…" : `从第 ${t.turnNo} 轮分叉`}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {!embedded ? (
        <div className="shrink-0 border-t border-black/[0.05] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{actions}</div>
      ) : null}
      {previewMedia ? (
        <div
          className="lg-sheet animate-lg-appear absolute inset-3 z-30 flex flex-col overflow-hidden rounded-[22px] p-4"
          role="dialog"
          aria-label={`成品 ${previewMedia.idx + 1} 预览`}
        >
          <SpecularEdge />
          <div className="flex items-center justify-between gap-2 pb-3">
            <p className="text-ios-body font-semibold text-black/85">本场成品 · 第 {previewMedia.idx + 1} 件</p>
            <button
              type="button"
              aria-label="关闭成品预览"
              onClick={() => setPreviewMedia(null)}
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-black/[0.06] text-black/60 transition-colors hover:bg-black/[0.10] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-[16px] bg-black/[0.04]">
            {previewMedia.item.kind === "video" ? (
              <video src={previewMedia.item.url} controls playsInline className="h-full max-h-full w-full bg-black object-contain" />
            ) : previewMedia.item.kind === "audio" ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
                <MediaThumb mediaType="audio" url={previewMedia.item.url} className="h-24 w-24 rounded-full" />
                <audio src={previewMedia.item.url} controls className="w-full max-w-sm" />
              </div>
            ) : (
              <MediaThumb url={previewMedia.item.url} mediaType="image" className="h-full w-full rounded-none object-contain" />
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={cn(PRIMARY_BTN, "h-11 px-5")}
              onClick={() => {
                bringIntoChat(sessionMediaRef(row, previewMedia.item, previewMedia.idx));
                setPreviewMedia(null);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              带入当前对话
            </button>
            <a href={previewMedia.item.url} target="_blank" rel="noreferrer" className={cn(SOFT_BTN, "h-11 px-4")}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              新标签页打开
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
