"use client";

// 「资产」工作面：资产＝用户收藏（星标）过的成品，且只有它（2026-11-26 用户裁定，覆盖 PRD §3.1 的「免星标三类」）。
// 「全部」与图/视频/音频只列星标媒体；角色卡/作品工程/配方不自动算资产，仅在用户主动点对应类型时才浏览。
// 单件为第一公民；原「资产包」退居「合集」收藏夹。
import { useLiveCanvas } from "@/lib/library/canvas-live";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, FolderOpen, FolderPlus, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useHistoryStore } from "@/hooks/use-history";
import { useLibraryRefIds, useLibraryViewReady } from "@/hooks/use-library";
import { LineageDrawer } from "@/components/lineage/LineageDrawer";
import { entryToLineageView } from "@/lib/media/lineage-view";
import { imageHelpers } from "@/lib/media/image-helpers";
import type { HistoryEntry } from "@/lib/media/history-types";
import { CHARACTER_CARD_KIND_LABEL } from "@/lib/media/character-cards";
import { fetchProjects, type ProjectSummaryRow } from "@/lib/canvas/review-client";
import {
  deleteCollection,
  fetchCharacterCards,
  fetchCollections,
  saveCollection,
  type AssetPack,
  type AssetPackItem,
  type CharacterCard,
} from "@/lib/library/library-client";
import {
  primaryMedia,
  refFromCharacterCard,
  refFromHistoryEntry,
  refFromProject,
  type AgentAssetRefPayload,
} from "@/lib/library/asset-ref";
import { showLibraryToast, toggleLibraryRef } from "@/lib/library/library-store";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { cn } from "@/lib/utils";
import { bringIntoChat } from "./library-actions";
import { useEntryViewer } from "./use-entry-viewer";
import { DetailActions } from "./DetailActions";
import { inRange, TIMES, timeRange, type TimeFilter } from "./time-range";
import { LibraryEntryGrid } from "./LibraryEntryGrid";
import { CanvasProjectPreview, getCachedProjectStat, loadProjectCache, useProjectPreviewVersion } from "./CanvasProjectPreview";
import { EntryDetail } from "./EntryDetail";
import { WorksDetailPanel } from "./WorksDetailPanel";
import { ConfirmDeleteSheet, FilterChip, PRIMARY_BTN, SOFT_BTN, SpecularEdge, StatusLine } from "./library-ui";
import {
  ChipDivider,
  ChipRow,
  HeaderTools,
  DetailProse,
  DetailShell,
  EmptyBlock,
  LibIconButton,
  LibSearch,
  MetaList,
  Popover,
  PopoverGroup,
  SectionHeading,
  StageMedia,
  TextRow,
  Tile,
  TileGrid,
  TileMedia,
  useDetailHeader,
  useLibraryChrome,
} from "./library-kit";

type TypeFilter = "all" | "image" | "video" | "audio" | "3d" | "project" | "setting";
const TYPES: ReadonlyArray<[TypeFilter, string]> = [
  ["all", "全部"], ["image", "图片"], ["video", "视频"], ["audio", "音频"], ["3d", "3D"], ["project", "作品"], ["setting", "设定"],
];
const EMPTY_BY_TYPE: Record<TypeFilter, { title: string; hint: string }> = {
  all: { title: "还没有资产", hint: "在生成历史里给满意的成品点一下星标，它就会出现在这里" },
  project: { title: "还没有作品工程", hint: "在对话里让助理拆分镜、建画布，作品会出现在这里" },
  image: { title: "还没有图片资产", hint: "在生成历史里给满意的图片点一下星标" },
  video: { title: "还没有视频资产", hint: "在生成历史里给满意的视频点一下星标" },
  audio: { title: "还没有音频资产", hint: "在生成历史里给满意的音频点一下星标" },
  "3d": { title: "还没有 3D 资产", hint: "在生成历史里给满意的模型点一下星标" },
  setting: { title: "还没有设定", hint: "在对话里让助理保存角色卡，或把好用的提示词存进合集，续拍时会自动沿用" },
};

function packItemRef(pack: AssetPack, item: AssetPackItem, idx: number): AgentAssetRefPayload {
  const url = item.mediaUrl ?? item.imageUrl;
  const mediaType = item.kind === "video" ? "video" : item.kind === "audio" ? "audio" : url ? "image" : undefined;
  return {
    refId: `packitem:${pack.id}:${idx}`,
    kind: "asset_item",
    title: item.title || pack.title,
    contextMode: "full",
    assetPackId: pack.id,
    ...(url ? { url } : {}),
    ...(mediaType ? { mediaType } : {}),
    ...(item.source?.type === "history" ? { historyId: item.source.id } : {}),
    ...(item.source?.sessionId ? { sourceSessionId: item.source.sessionId } : {}),
    ...(item.content ? { promptSnippet: item.content.slice(0, 120) } : {}),
  };
}

type AssetPreviewItem =
  | { kind: "character"; card: CharacterCard }
  | { kind: "recipe"; pack: AssetPack; item: AssetPackItem; idx: number }
  | { kind: "pack_item"; pack: AssetPack; item: AssetPackItem; idx: number };

export function AssetsView({ pickerMode, localAttachCount }: { pickerMode: boolean; localAttachCount: number }) {
  const history = useHistoryStore();
  const { search, entries, loading, loadingMore, hasMore, loadMore, toggleStar, remove, error, facets } = history;
  const [keyword, setKeyword] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [time, setTime] = useState<TimeFilter>("any");
  const [modelId, setModelId] = useState("");
  const [collection, setCollection] = useState<string>("all"); // all | recent | <packId>
  const [cards, setCards] = useState<CharacterCard[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummaryRow[] | null>(null);
  const [packs, setPacks] = useState<AssetPack[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<HistoryEntry | null>(null);
  const [previewItem, setPreviewItem] = useState<AssetPreviewItem | null>(null);
  const [lineage, setLineage] = useState<HistoryEntry | null>(null);
  const [openProject, setOpenProject] = useState<ProjectSummaryRow | null>(null);
  const [collectMode, setCollectMode] = useState(false);
  const [collectSel, setCollectSel] = useState<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openPopover, setOpenPopover] = useState<"collection" | "filter" | null>(null);
  const [newName, setNewName] = useState("");
  const [collectNewName, setCollectNewName] = useState<string | null>(null);
  const pickedHistory = useLibraryRefIds("history:");
  const pickedOther = useLibraryRefIds("");
  const live = useLiveCanvas();
  useProjectPreviewVersion();
  const kwTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { toolSlot } = useLibraryChrome();
  const headerRef = useRef<HTMLDivElement | null>(null);
  const [loadStarted, setLoadStarted] = useState(false);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setOpenPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpenPopover(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openPopover]);

  const range = useMemo(() => timeRange(time), [time]);
  const runSearch = useCallback(
    (kw: string, model: string, r: { since?: number; until?: number }) =>
      search({ starredOnly: true, ...(kw.trim() ? { keyword: kw.trim() } : {}), ...(model ? { modelId: model } : {}), ...r }),
    [search],
  );

  const loadOthers = useCallback(async () => {
    setLoadErr(null);
    void loadProjectCache();
    const [c, p, k] = await Promise.allSettled([fetchCharacterCards(), fetchProjects(), fetchCollections()]);
    setCards(c.status === "fulfilled" ? c.value : null);
    setProjects(p.status === "fulfilled" ? p.value : null);
    setPacks(k.status === "fulfilled" ? k.value : null);
    if (c.status === "rejected" || p.status === "rejected" || k.status === "rejected") setLoadErr("部分资产未能加载，结果未知，请重试");
  }, []);

  useEffect(() => {
    if (!history.isLoggedIn) return;
    runSearch("", "", {});
    setLoadStarted(true);
    void loadOthers();
    // 进入本面＝拉一次；筛选变更走下方 handler
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.isLoggedIn]);

  useLibraryViewReady("open_assets", "asset", loadStarted && history.loaded && !loading && !error && !loadErr && cards !== null && projects !== null && packs !== null);

  function applyFilters(next: { kw?: string; model?: string; t?: TimeFilter }) {
    const kw = next.kw ?? keyword;
    const model = next.model ?? modelId;
    const t = next.t ?? time;
    runSearch(kw, model, timeRange(t));
  }

  const kw = keyword.trim().toLowerCase();
  const kwNorm = toSimplified(kw);
  const showMedia = type === "all" || type === "image" || type === "video" || type === "audio" || type === "3d";
  const mediaEntries = useMemo(() => {
    let list = entries.filter((e) => e.starred === true);
    if (collection === "recent") list = list.filter((e) => e.generatedAt >= Date.now() - 7 * 86_400_000);
    if (type === "image" || type === "video" || type === "audio" || type === "3d") {
      list = list.filter((e) => primaryMedia(e)?.mediaType === type);
    }
    return list;
  }, [entries, type, collection]);

  const openEntry = useEntryViewer(mediaEntries, setDetail);

  const shownCards = useMemo(
    () =>
      type === "setting" // 「全部」只含收藏过的成品；角色设定/作品/配方只在用户主动点对应类型时浏览
        ? (cards ?? []).filter((c) => !kw || toSimplified(c.name).toLowerCase().includes(kwNorm) || c.name.toLowerCase().includes(kw))
        : [],
    [cards, type, kw, kwNorm],
  );
  const shownProjects = useMemo(
    () =>
      type === "project"
        ? (projects ?? []).filter(
            (p) =>
              p.nodeCount > 0 && // 空画布（还没长出任何节点）不是作品，不进资产
              (!kw || toSimplified(p.title).toLowerCase().includes(kwNorm) || p.title.toLowerCase().includes(kw)) &&
              (time === "any" || inRange(Date.parse(p.updatedAt) || 0, range)),
          )
        : [],
    [projects, type, kw, kwNorm, time, range],
  );
  const recipeItems = useMemo(() => {
    if (type !== "setting") return [];
    return (packs ?? []).flatMap((p) =>
      p.items.flatMap((it, idx) => {
        if (it.kind !== "prompt" && it.kind !== "recipe") return [];
        const raw = `${it.title}${it.content ?? ""}`;
        if (kw && !toSimplified(raw).toLowerCase().includes(kwNorm) && !raw.toLowerCase().includes(kw)) return [];
        return [{ pack: p, it, idx }];
      }),
    );
  }, [packs, type, kw, kwNorm]);
  const activePack = packs?.find((p) => p.id === collection) ?? null;

  const onToggleSelect = useCallback(
    (id: string) => {
      const e = entries.find((x) => x.id === id);
      if (!e) return;
      if (pickerMode) toggleLibraryRef(refFromHistoryEntry(e), localAttachCount);
      else
        setCollectSel((prev) => {
          const n = new Set(prev);
          if (n.has(id)) n.delete(id);
          else n.add(id);
          return n;
        });
    },
    [entries, pickerMode, localAttachCount],
  );

  const onDownload = useCallback(async (entry: HistoryEntry) => {
    const m = primaryMedia(entry);
    if (!m) return showLibraryToast("这条记录没有可下载的文件。");
    try {
      await imageHelpers.download(m.url, entry.modelId ?? "asset");
    } catch {
      showLibraryToast("下载失败，请稍后重试。");
    }
  }, []);

  async function unstar(id: string) {
    await toggleStar(id);
    showLibraryToast("已移出资产 · 仍保留在生成历史");
  }

  async function doDelete(id: string) {
    setConfirmDeleteId(null);
    const ok = await remove([id]);
    if (!ok) showLibraryToast(error ?? "删除失败，记录原样保留。");
  }

  async function createCollection(name: string, withIds: string[]) {
    const items: AssetPackItem[] = withIds.flatMap((id) => {
      const e = entries.find((x) => x.id === id);
      const m = e ? primaryMedia(e) : null;
      if (!e || !m || m.mediaType === "3d") return [];
      return [{
        kind: m.mediaType === "image" ? ("image" as const) : m.mediaType,
        title: (e.prompt || "素材").slice(0, 40),
        ...(m.mediaType === "image" ? { imageUrl: m.url } : { mediaUrl: m.url }),
        source: { type: "history" as const, id: e.id },
      }];
    });
    try {
      const now = new Date().toISOString();
      const pack = await saveCollection({ id: `col_${Date.now().toString(36)}`, title: name.trim() || "新合集", items, tags: ["collection"], createdAt: now, updatedAt: now });
      setPacks((p) => [...(p ?? []), pack]);
      setCollection(pack.id);
      showLibraryToast(`已建合集「${toSimplified(pack.title)}」${items.length ? ` · ${items.length} 件` : ""}`);
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "合集没建成，原样保留");
    }
  }
  async function addToCollection(pack: AssetPack) {
    const adds = [...collectSel].flatMap((id) => {
      const e = entries.find((x) => x.id === id);
      const m = e ? primaryMedia(e) : null;
      if (!e || !m || m.mediaType === "3d") return [];
      return [{
        kind: m.mediaType === "image" ? ("image" as const) : m.mediaType,
        title: (e.prompt || "素材").slice(0, 40),
        ...(m.mediaType === "image" ? { imageUrl: m.url } : { mediaUrl: m.url }),
        source: { type: "history" as const, id: e.id },
      } as AssetPackItem];
    });
    try {
      const saved = await saveCollection({ ...pack, items: [...pack.items, ...adds] });
      setPacks((p) => (p ?? []).map((x) => (x.id === saved.id ? saved : x)));
      setCollectSel(new Set());
      setCollectMode(false);
      setCollectNewName(null);
      showLibraryToast(`已收纳 ${adds.length} 件进「${toSimplified(pack.title)}」`);
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "收纳失败，原样保留");
    }
  }
  async function dropCollection(pack: AssetPack) {
    try {
      await deleteCollection(pack.id);
      setPacks((p) => (p ?? []).filter((x) => x.id !== pack.id));
      setCollection("all");
      showLibraryToast(`已删除合集「${toSimplified(pack.title)}」（里面的素材不受影响）`);
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "删除失败");
    }
  }


  if (openProject) return <WorksDetailPanel projectId={openProject.id} title={toSimplified(openProject.title)} onBack={() => setOpenProject(null)} />;
  if (previewItem && !pickerMode) return <AssetItemDetail item={previewItem} onBack={() => setPreviewItem(null)} />;
  if (detail && !pickerMode) {
    const live = entries.find((e) => e.id === detail.id) ?? detail;
    return (
      <>
        <EntryDetail entry={live} onBack={() => setDetail(null)} onToggleStar={(id) => void unstar(id)} onShowLineage={setLineage} />
        {lineage ? <LineageDrawer host={entryToLineageView(lineage)} hostKindLabel="生成记录" onClose={() => setLineage(null)} /> : null}
      </>
    );
  }

  const collectingOrPicking = pickerMode || collectMode;
  const loadingAny = (loading && entries.length === 0) || cards === null || projects === null || packs === null;
  const nothing = !loadingAny && !activePack && !(type === "setting" && live?.projectId) && (!showMedia || mediaEntries.length === 0) && shownCards.length === 0 && shownProjects.length === 0 && recipeItems.length === 0;
  const hasActiveFilters = time !== "any" || modelId !== "";
  const collectionLabel = activePack ? toSimplified(activePack.title) : collection === "recent" ? "最近星标" : "全部资产";
  const activeModelLabel = modelId ? toSimplified(facets?.models?.find((m) => m.value === modelId)?.label ?? modelId) : "";
  const activeTimeLabel = time !== "any" ? TIMES.find(([k]) => k === time)?.[1] ?? "" : "";
  const canCollect = !pickerMode && showMedia && !activePack && mediaEntries.length > 0;
  const gridSelected = pickerMode ? new Set([...pickedHistory].map((id) => id.slice("history:".length))) : collectSel;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={headerRef} className="relative shrink-0 space-y-2.5 px-4 pb-2">
        <HeaderTools>
          <LibSearch
            value={keyword}
            placeholder="搜索资产"
            label="搜索资产"
            onChange={(v) => {
              setKeyword(v);
              if (kwTimer.current) clearTimeout(kwTimer.current);
              kwTimer.current = setTimeout(() => applyFilters({ kw: v }), v ? 350 : 0);
            }}
          />
          <LibIconButton
            label="筛选时间与模型"
            expanded={openPopover === "filter"}
            active={openPopover === "filter" || hasActiveFilters}
            dot={hasActiveFilters}
            onClick={() => setOpenPopover((p) => (p === "filter" ? null : "filter"))}
          >
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </LibIconButton>
        </HeaderTools>

        <ChipRow label="资产类型">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === "collection" ? null : "collection"))}
            aria-expanded={openPopover === "collection"}
            aria-haspopup="dialog"
            className={cn("style-chip", (collection !== "all" || openPopover === "collection") ? "active" : "!bg-transparent hover:!bg-black/[0.05]")}
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            <span className="max-w-[8rem] truncate">{collectionLabel}</span>
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", openPopover === "collection" && "rotate-180")} aria-hidden="true" />
          </button>
          <ChipDivider />
          {TYPES.map(([k, l]) => <FilterChip key={k} active={type === k} onClick={() => setType(k)}>{l}</FilterChip>)}
        </ChipRow>

        {hasActiveFilters ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeTimeLabel ? (
              <button type="button" onClick={() => { setTime("any"); applyFilters({ t: "any" }); }} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-ios-blue/[0.12] px-3 text-ios-footnote font-medium text-ios-blue">
                {activeTimeLabel}
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            {activeModelLabel ? (
              <button type="button" onClick={() => { setModelId(""); applyFilters({ model: "" }); }} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-ios-blue/[0.12] px-3 text-ios-footnote font-medium text-ios-blue">
                <span className="max-w-[10rem] truncate">{activeModelLabel}</span>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}

        {openPopover === "collection" ? (
          <Popover onClose={() => setOpenPopover(null)} label="合集管理" className={toolSlot ? "left-4 top-[2.75rem]" : "left-4 top-[6.25rem]"}>
            <PopoverGroup title="合集">
              <FilterChip active={collection === "all"} onClick={() => { setCollection("all"); setOpenPopover(null); }}>全部资产</FilterChip>
              <FilterChip active={collection === "recent"} onClick={() => { setCollection("recent"); setOpenPopover(null); }}>最近星标</FilterChip>
              {(packs ?? []).map((p) => (
                <FilterChip key={p.id} active={collection === p.id} onClick={() => { setCollection(p.id); setOpenPopover(null); }}>
                  <span className="max-w-[9rem] truncate">{toSimplified(p.title)}</span>
                </FilterChip>
              ))}
            </PopoverGroup>
            <div className="flex items-center gap-2">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newName.trim()) {
                    void createCollection(newName, []);
                    setNewName("");
                    setOpenPopover(null);
                  }
                }}
                placeholder="新合集名称"
                aria-label="新合集名称"
                className="h-11 min-w-0 flex-1 rounded-[14px] bg-black/[0.05] px-3 text-base outline-none placeholder:text-black/40 focus:ring-2 focus:ring-ring/25"
              />
              <button
                type="button"
                disabled={!newName.trim()}
                onClick={() => {
                  void createCollection(newName, []);
                  setNewName("");
                  setOpenPopover(null);
                }}
                className={cn(PRIMARY_BTN, "h-11 px-4")}
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />新建
              </button>
            </div>
            {activePack || canCollect ? (
              <div className="flex flex-wrap items-center gap-2">
                {canCollect ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCollectMode((m) => !m);
                      setCollectSel(new Set());
                      setCollectNewName(null);
                      setOpenPopover(null);
                    }}
                    className={cn(SOFT_BTN, "h-11")}
                  >
                    {collectMode ? "退出批量收纳" : "批量收纳进合集"}
                  </button>
                ) : null}
                {activePack ? (
                  <button
                    type="button"
                    onClick={() => { void dropCollection(activePack); setOpenPopover(null); }}
                    className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full bg-ios-red/[0.10] px-4 text-ios-footnote font-medium text-ios-red transition-colors hover:bg-ios-red/[0.16]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />删除当前合集
                  </button>
                ) : null}
              </div>
            ) : null}
          </Popover>
        ) : null}

        {openPopover === "filter" ? (
          <Popover onClose={() => setOpenPopover(null)} label="时间与模型筛选" className={toolSlot ? "right-4 top-0" : "right-4 top-[3.625rem]"}>
            <PopoverGroup title="时间">
              {TIMES.map(([k, l]) => (
                <FilterChip key={k} active={time === k} onClick={() => { setTime(k); applyFilters({ t: k }); }}>{l}</FilterChip>
              ))}
            </PopoverGroup>
            <PopoverGroup title="生成模型">
              <FilterChip active={!modelId} onClick={() => { setModelId(""); applyFilters({ model: "" }); }}>全部模型</FilterChip>
              {(facets?.models ?? []).map((m) => (
                <FilterChip
                  key={m.value}
                  active={modelId === m.value}
                  onClick={() => {
                    const next = modelId === m.value ? "" : m.value;
                    setModelId(next);
                    applyFilters({ model: next });
                  }}
                >
                  {toSimplified(m.label)}
                </FilterChip>
              ))}
            </PopoverGroup>
            {hasActiveFilters ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setTime("any");
                    setModelId("");
                    applyFilters({ t: "any", model: "" });
                    setOpenPopover(null);
                  }}
                  className="cursor-pointer text-ios-footnote font-medium text-ios-blue"
                >
                  重置筛选
                </button>
              </div>
            ) : null}
          </Popover>
        ) : null}
      </div>

      <div className={cn("min-h-0 flex-1 overflow-y-auto px-4", collectMode ? "pb-28" : "pb-6")}>
        <StatusLine loading={loadingAny} error={loadErr ?? (error && entries.length === 0 ? error : null)} onRetry={() => { void loadOthers(); runSearch(keyword, modelId, range); }} />
        {nothing ? (
          <EmptyBlock
            title={kw || hasActiveFilters ? "没有符合条件的资产" : EMPTY_BY_TYPE[type].title}
            hint={kw || hasActiveFilters ? "换个关键词，或清掉筛选再看看" : EMPTY_BY_TYPE[type].hint}
          />
        ) : null}
        {activePack ? (
          <section>
            <SectionHeading count={activePack.items.length}>{toSimplified(activePack.title)}</SectionHeading>
            <TileGrid>
              {activePack.items.map((it, idx) => {
                const ref = packItemRef(activePack, it, idx);
                const title = toSimplified(it.title || activePack.title);
                return (
                  <Tile
                    key={`${idx}-${it.title}`}
                    label={title}
                    kind={ref.mediaType === "video" ? "video" : ref.mediaType === "audio" ? "audio" : "image"}
                    picked={pickedOther.has(ref.refId)}
                    selectable={pickerMode}
                    onClick={() => (pickerMode ? toggleLibraryRef(ref, localAttachCount) : setPreviewItem({ kind: "pack_item", pack: activePack, item: it, idx }))}
                    media={<TileMedia url={ref.url} mediaType={ref.mediaType} />}
                    {...(ref.mediaType === "video" || ref.mediaType === "audio" ? { playUrl: ref.url ?? null } : {})}
                    dragRef={ref}
                    {...(pickerMode ? {} : { onBring: () => bringIntoChat(ref) })}
                  />
                );
              })}
            </TileGrid>
            {activePack.items.length === 0 ? <EmptyBlock title="合集还是空的" hint="在「全部资产」里勾选素材收纳进来" /> : null}
          </section>
        ) : (
          <div className="space-y-3">
            {shownProjects.length + shownCards.length > 0 ? (
              <TileGrid>
                {shownProjects.map((p) => {
                  const ref = refFromProject({ id: p.id, title: p.title });
                  const previewStat = getCachedProjectStat(p.id);
                  const sub = previewStat && previewStat.percent > 0 ? `${p.nodeCount} 个节点 · ${previewStat.percent}%` : `${p.nodeCount} 个节点`;
                  const title = toSimplified(p.title) || "未命名作品";
                  return (
                    <Tile
                      key={p.id}
                      label={`作品 ${title}`}
                      title={title}
                      sub={sub}
                      picked={pickedOther.has(ref.refId)}
                      selectable={pickerMode}
                      onClick={() => (pickerMode ? toggleLibraryRef(ref, localAttachCount) : setOpenProject(p))}
                      media={<CanvasProjectPreview projectId={p.id} fallbackNodeCount={p.nodeCount} className="h-full" />}
                      dragRef={ref}
                      {...(pickerMode ? {} : { onBring: () => bringIntoChat(ref) })}
                    />
                  );
                })}
                {shownCards.map((c) => {
                  const ref = refFromCharacterCard({ id: c.id, name: c.name, imageUrl: c.references[0]?.url ?? null, summary: c.prompt });
                  return (
                    <Tile
                      key={c.id}
                      label={`${CHARACTER_CARD_KIND_LABEL[c.kind] ?? "角色"} ${toSimplified(c.name)}`}
                      title={toSimplified(c.name)}
                      sub={`${CHARACTER_CARD_KIND_LABEL[c.kind] ?? "角色"}${live?.activeCardIds.includes(c.id) ? " · 已锁定" : ""}`}
                      picked={pickedOther.has(ref.refId)}
                      selectable={pickerMode}
                      onClick={() => (pickerMode ? toggleLibraryRef(ref, localAttachCount) : setPreviewItem({ kind: "character", card: c }))}
                      media={<TileMedia url={ref.url} mediaType="image" />}
                      dragRef={ref}
                      {...(pickerMode ? {} : { onBring: () => bringIntoChat(ref) })}
                    />
                  );
                })}
              </TileGrid>
            ) : null}
            {recipeItems.length > 0 ? (
              <div className="flex flex-col gap-2">
                {recipeItems.map(({ pack, it, idx }) => {
                  const ref = packItemRef(pack, it, idx);
                  return (
                    <TextRow
                      key={ref.refId}
                      title={toSimplified(it.title)}
                      body={toSimplified(it.content ?? "")}
                      picked={pickedOther.has(ref.refId)}
                      selectable={pickerMode}
                      onClick={() => (pickerMode ? toggleLibraryRef(ref, localAttachCount) : setPreviewItem({ kind: "recipe", pack, item: it, idx }))}
                      dragRef={ref}
                      {...(pickerMode ? {} : { onBring: () => bringIntoChat(ref) })}
                    />
                  );
                })}
              </div>
            ) : null}
            {type === "setting" && live?.projectId ? (
              <section aria-label="本项目资产归属" className="space-y-2 pt-2">
                <SectionHeading>本项目资产归属</SectionHeading>
                {live.renderProjectAssets()}
              </section>
            ) : null}
            {showMedia && mediaEntries.length > 0 ? (
              <LibraryEntryGrid
                entries={mediaEntries}
                selectionMode={collectingOrPicking}
                selectedIds={gridSelected}
                loadingMore={loadingMore}
                hasMore={hasMore}
                onLoadMore={loadMore}
                onOpen={openEntry}
                onToggleSelect={onToggleSelect}
                onBring={(e) => bringIntoChat(refFromHistoryEntry(e))}
              />
            ) : null}
          </div>
        )}
      </div>
      {collectMode ? (
        <div
          role="region"
          aria-label="批量收纳操作栏"
          className="lg-sheet animate-lg-appear absolute inset-x-4 bottom-4 z-20 overflow-hidden rounded-[20px] !bg-white/[0.96] p-3.5 backdrop-blur-xl"
        >
          <SpecularEdge />
          <div className="flex items-center justify-between gap-2">
            <p className="text-ios-subhead font-medium text-black/80">
              {collectSel.size > 0 ? `已选 ${collectSel.size} 件` : "点选上方的成品进行收纳"}
            </p>
            <button
              type="button"
              className="inline-flex h-9 cursor-pointer items-center rounded-full bg-black/[0.06] px-3.5 text-ios-footnote font-medium text-black/70 transition-colors hover:bg-black/[0.10] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              onClick={() => {
                setCollectMode(false);
                setCollectSel(new Set());
                setCollectNewName(null);
              }}
            >
              退出
            </button>
          </div>
          {collectSel.size > 0 ? (
            <div className="mt-2.5 flex items-center gap-2">
              {collectNewName === null ? (
                <>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {(packs ?? []).map((p) => (
                      <button key={p.id} type="button" className={cn(PRIMARY_BTN, "h-10 shrink-0 px-3.5")} onClick={() => void addToCollection(p)}>
                        放入「{toSimplified(p.title)}」
                      </button>
                    ))}
                    {(packs ?? []).length === 0 ? <span className="text-ios-footnote text-black/50">暂无合集，先新建一个</span> : null}
                  </div>
                  <button type="button" className={cn(SOFT_BTN, "h-10 shrink-0 px-3.5")} onClick={() => setCollectNewName("")}>
                    + 新合集
                  </button>
                </>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    autoFocus
                    value={collectNewName}
                    onChange={(e) => setCollectNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && collectNewName.trim()) {
                        void createCollection(collectNewName, [...collectSel]);
                        setCollectSel(new Set());
                        setCollectMode(false);
                        setCollectNewName(null);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setCollectNewName(null);
                      }
                    }}
                    placeholder="新合集名称"
                    aria-label="新合集名称"
                    className="h-10 min-w-0 flex-1 rounded-[14px] bg-black/[0.05] px-3 text-base outline-none focus:ring-2 focus:ring-ring/25"
                  />
                  <button
                    type="button"
                    disabled={!collectNewName.trim()}
                    className={cn(PRIMARY_BTN, "h-10 shrink-0 px-4")}
                    onClick={() => {
                      void createCollection(collectNewName, [...collectSel]);
                      setCollectSel(new Set());
                      setCollectMode(false);
                      setCollectNewName(null);
                    }}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />创建
                  </button>
                  <button type="button" className={cn(SOFT_BTN, "h-10 shrink-0 px-3")} onClick={() => setCollectNewName(null)}>
                    取消
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      {confirmDeleteId ? (
        <ConfirmDeleteSheet
          title="删除这条资产记录？"
          description="删除后不可恢复；已加入资产合集的引用不受影响。"
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() => void doDelete(confirmDeleteId)}
        />
      ) : null}
      {lineage ? <LineageDrawer host={entryToLineageView(lineage)} hostKindLabel="生成记录" onClose={() => setLineage(null)} /> : null}
    </div>
  );
}

function AssetItemDetail({ item, onBack }: { item: AssetPreviewItem; onBack: () => void }) {
  const [selectedRefIdx, setSelectedRefIdx] = useState(0);
  const [err, setErr] = useState("");
  const live = useLiveCanvas();
  const title =
    item.kind === "character" ? toSimplified(item.card.name) : toSimplified(item.item.title || item.pack.title);
  useDetailHeader({ title, onBack });

  if (item.kind === "character") {
    const { card } = item;
    const refs = card.references ?? [];
    const activeIdx = refs.length > 0 ? Math.min(selectedRefIdx, refs.length - 1) : 0;
    const activeUrl = refs[activeIdx]?.url ?? null;
    const ref = refFromCharacterCard({ id: card.id, name: card.name, imageUrl: activeUrl, summary: card.prompt });
    const kindLabel = CHARACTER_CARD_KIND_LABEL[card.kind] ?? "角色";
    const locked = live?.activeCardIds.includes(card.id) === true;
    return (
      <DetailShell
        stage={<StageMedia url={activeUrl} mediaType="image" alt={toSimplified(card.name)} />}
        aside={
          <div className="space-y-4">
            <p className="text-ios-footnote text-black/45">{kindLabel}</p>
            {refs.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="listbox" aria-label="参考图">
                {refs.map((r, idx) => (
                  <button
                    key={`${idx}-${r.url}`}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIdx}
                    aria-label={r.name || `参考图 ${idx + 1}`}
                    onClick={() => setSelectedRefIdx(idx)}
                    className={cn(
                      "h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-[12px] bg-black/[0.05] transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                      idx === activeIdx ? "ring-2 ring-ios-blue" : "opacity-60 hover:opacity-100",
                    )}
                  >
                    <TileMedia url={r.url} mediaType="image" />
                  </button>
                ))}
              </div>
            ) : null}
            {live?.projectId ? (
              <div className="flex items-center justify-between gap-3 rounded-[14px] bg-black/[0.04] px-3.5 py-3">
                <p className="min-w-0 text-ios-footnote leading-snug text-black/55">
                  {locked ? "已锁定到当前画布：这个画布里所有生成都会自动带上它" : "锁定后，当前画布里所有生成都会自动带上它"}
                </p>
                <button
                  type="button"
                  onClick={() => live.toggleCard(card.id)}
                  aria-pressed={locked}
                  className={cn(locked ? SOFT_BTN : PRIMARY_BTN, "h-10 shrink-0 px-4")}
                >
                  {locked ? "解除锁定" : "锁定到画布"}
                </button>
              </div>
            ) : null}
            <DetailProse>{card.prompt?.trim() ? toSimplified(card.prompt) : "无文字设定，仅参考图"}</DetailProse>
            {card.negativePrompt?.trim() ? <p className="text-ios-footnote text-black/45">避免：{toSimplified(card.negativePrompt)}</p> : null}
          </div>
        }
        actions={<DetailActions contextRef={ref} />}
      />
    );
  }

  const { pack, item: it, idx } = item;
  const ref = packItemRef(pack, it, idx);
  const hasMedia = Boolean(ref.url);

  async function downloadMedia() {
    if (!ref.url) return;
    try {
      await imageHelpers.download(ref.url, it.title || pack.title || "asset");
    } catch {
      setErr("下载失败，请稍后重试。");
    }
  }

  return (
    <DetailShell
      stage={hasMedia ? <StageMedia url={ref.url} mediaType={ref.mediaType} /> : null}
      aside={
        <div className="space-y-4">
          <p className="text-ios-footnote text-black/45">合集「{toSimplified(pack.title)}」</p>
          {it.content?.trim() ? <DetailProse>{toSimplified(it.content)}</DetailProse> : null}
          <MetaList rows={[["模型", it.modelId], ["尺寸", it.size]]} />
          {err ? <p className="text-ios-footnote text-ios-red">{err}</p> : null}
        </div>
      }
      actions={<DetailActions contextRef={ref} {...(hasMedia ? { onDownload: () => void downloadMedia() } : {})} />}
    />
  );
}
