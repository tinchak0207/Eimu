"use client";

// 「生成历史」工作面（PRD §3.2）：吸收原 /history——筛选、星标、血缘、批量清理；
// 未星标记录也能直接带入对话；草稿流水 → 星标审核 → 沉淀资产。
// 与「资产」面同一套工具条＋瓦片：搜索框 + 图标钮 + 一排类型 chip，时间/模型/导出收进下拉。
import { useEntryViewer } from "./use-entry-viewer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, ListChecks, SlidersHorizontal, X } from "lucide-react";
import { useHistoryStore } from "@/hooks/use-history";
import { useLibraryRefIds, useLibraryViewReady } from "@/hooks/use-library";
import { LineageDrawer } from "@/components/lineage/LineageDrawer";
import { entryToLineageView } from "@/lib/media/lineage-view";
import { exportHistoryCsv, exportHistoryJson } from "@/lib/media/history-export";
import { NON_DELIVERABLE_ENTRY_KINDS } from "@/lib/media/history-types";
import { filterableDeliverableKinds } from "@/lib/media/deliverable-kind";
import type { HistoryEntry, HistoryEntryKind, HistoryQuery } from "@/lib/media/history-types";
import { refFromHistoryEntry } from "@/lib/library/asset-ref";
import { showLibraryToast, toggleLibraryRef } from "@/lib/library/library-store";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { cn } from "@/lib/utils";
import { bringIntoChat } from "./library-actions";
import { EntryDetail } from "./EntryDetail";
import { LibraryEntryGrid } from "./LibraryEntryGrid";
import { ConfirmDeleteSheet, FilterChip, PRIMARY_BTN, SOFT_BTN, SpecularEdge, StatusLine } from "./library-ui";
import { ChipRow, EmptyBlock, HeaderTools, LibIconButton, LibSearch, Popover, PopoverGroup, useLibraryChrome } from "./library-kit";
import { TIMES, timeRange, type TimeFilter } from "./time-range";

const KIND_LABEL: Record<string, string> = { workflow: "工作流" };

export function HistoryView({ pickerMode, localAttachCount }: { pickerMode: boolean; localAttachCount: number }) {
  const history = useHistoryStore();
  const { search, entries, query, facets, loading, loadingMore, hasMore, loadMore, toggleStar, remove, error } = history;
  const [detail, setDetail] = useState<HistoryEntry | null>(null);
  const [lineage, setLineage] = useState<HistoryEntry | null>(null);
  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [keyword, setKeyword] = useState(query.keyword ?? "");
  const [popover, setPopover] = useState(false);
  const [time, setTime] = useState<TimeFilter>("any");
  const pickedIds = useLibraryRefIds("history:");
  const kwTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { toolSlot } = useLibraryChrome();
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [loadStarted, setLoadStarted] = useState(false);

  useEffect(() => {
    if (!history.isLoggedIn) return;
    search({});
    setLoadStarted(true);
    // 进入本面＝全量流水（星标筛选只属于「资产」面）；之后筛选变更走 patch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.isLoggedIn]);

  useLibraryViewReady("open_history", "history", loadStarted && history.loaded && !loading && !error);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) setPopover(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPopover(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [popover]);

  const openEntry = useEntryViewer(entries, setDetail);
  const liveDetail = detail ? entries.find((e) => e.id === detail.id) ?? detail : null;
  const selectedForGrid = useMemo(() => (pickerMode ? new Set([...pickedIds].map((id) => id.slice("history:".length))) : selected), [pickerMode, pickedIds, selected]);

  const patch = useCallback((next: Partial<HistoryQuery>) => search({ ...query, ...next }), [search, query]);
  const selectKind = (value: HistoryEntryKind | undefined) => patch({ entryKind: query.entryKind === value ? undefined : value, withImageOnly: undefined });

  const onToggleSelect = useCallback(
    (id: string) => {
      if (pickerMode) {
        const e = entries.find((x) => x.id === id);
        if (e) toggleLibraryRef(refFromHistoryEntry(e), localAttachCount);
        return;
      }
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [pickerMode, entries, localAttachCount],
  );

  const doDelete = useCallback(async () => {
    const ids = confirmDelete;
    setConfirmDelete(null);
    if (!ids?.length) return;
    const ok = await remove(ids);
    if (ok) {
      setSelected(new Set());
      setMulti(false);
      setDetail(null);
    } else showLibraryToast(error ?? "删除失败，记录原样保留。");
  }, [confirmDelete, remove, error]);

  if (liveDetail && !pickerMode) {
    return (
      <>
        <EntryDetail entry={liveDetail} onBack={() => setDetail(null)} onToggleStar={toggleStar} onShowLineage={setLineage} />
        {lineage ? <LineageDrawer host={entryToLineageView(lineage)} hostKindLabel="生成记录" onClose={() => setLineage(null)} onJump={() => false} /> : null}
      </>
    );
  }

  const kindOptions: ReadonlyArray<{ value: HistoryEntryKind; label: string }> = [
    ...filterableDeliverableKinds().map((k) => ({ value: k.id as HistoryEntryKind, label: k.label })),
    ...NON_DELIVERABLE_ENTRY_KINDS.map((id) => ({ value: id as HistoryEntryKind, label: KIND_LABEL[id] ?? id })),
  ];
  const hasPopoverFilters = Boolean(query.modelId) || time !== "any";
  const hasAnyFilter = hasPopoverFilters || Boolean(query.entryKind) || Boolean(query.starredOnly) || Boolean(query.keyword);
  const exportable = (fn: (e: HistoryEntry[]) => void) => () => {
    if (!entries.length) return showLibraryToast("当前没有可导出的生成记录。");
    fn(entries);
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={toolbarRef} className="relative shrink-0 space-y-2.5 px-4 pb-2">
        <HeaderTools>
          <LibSearch
            value={keyword}
            placeholder="搜索提示词或模型"
            label="搜索生成历史"
            onChange={(v) => {
              setKeyword(v);
              if (kwTimer.current) clearTimeout(kwTimer.current);
              kwTimer.current = setTimeout(() => patch({ keyword: v || undefined }), v ? 320 : 0);
            }}
          />
          <LibIconButton label="时间、模型与导出" expanded={popover} active={popover || hasPopoverFilters} dot={hasPopoverFilters} onClick={() => setPopover((p) => !p)}>
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </LibIconButton>
          {!pickerMode && entries.length > 0 ? (
            <LibIconButton
              label={multi ? "退出多选" : "多选清理"}
              active={multi}
              onClick={() => {
                setMulti((m) => !m);
                setSelected(new Set());
              }}
            >
              <ListChecks className="h-5 w-5" aria-hidden="true" />
            </LibIconButton>
          ) : null}
        </HeaderTools>
        <ChipRow label="记录类型">
          <FilterChip active={!query.entryKind && !query.starredOnly} onClick={() => patch({ entryKind: undefined, starredOnly: undefined, withImageOnly: undefined })}>全部</FilterChip>
          <FilterChip active={Boolean(query.starredOnly)} onClick={() => patch({ starredOnly: query.starredOnly ? undefined : true })}>已收藏</FilterChip>
          {kindOptions.map((o) => (
            <FilterChip key={o.value} active={query.entryKind === o.value} onClick={() => selectKind(o.value)}>{o.label}</FilterChip>
          ))}
        </ChipRow>
        {popover ? (
          <Popover onClose={() => setPopover(false)} label="时间、模型与导出" className={toolSlot ? "right-4 top-0" : "right-4 top-[3.625rem]"}>
            <PopoverGroup title="时间">
              {TIMES.map(([k, l]) => (
                <FilterChip
                  key={k}
                  active={time === k}
                  onClick={() => {
                    setTime(k);
                    const r = timeRange(k);
                    patch({ since: r.since, until: r.until });
                  }}
                >
                  {l}
                </FilterChip>
              ))}
            </PopoverGroup>
            <PopoverGroup title="生成模型">
              <FilterChip active={!query.modelId} onClick={() => patch({ modelId: undefined })}>全部模型</FilterChip>
              {(facets?.models ?? []).map((m) => (
                <FilterChip key={m.value} active={query.modelId === m.value} onClick={() => patch({ modelId: query.modelId === m.value ? undefined : m.value })}>
                  {toSimplified(m.label)}
                </FilterChip>
              ))}
            </PopoverGroup>
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <button type="button" className={cn(SOFT_BTN, "h-9 px-3")} onClick={exportable(exportHistoryCsv)}><Download className="h-3.5 w-3.5" aria-hidden="true" />CSV</button>
                <button type="button" className={cn(SOFT_BTN, "h-9 px-3")} onClick={exportable(exportHistoryJson)}><Download className="h-3.5 w-3.5" aria-hidden="true" />JSON</button>
              </div>
              {hasPopoverFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setTime("any");
                    patch({ modelId: undefined, since: undefined, until: undefined });
                    setPopover(false);
                  }}
                  className="cursor-pointer text-ios-footnote font-medium text-ios-blue"
                >
                  重置
                </button>
              ) : null}
            </div>
          </Popover>
        ) : null}
        {query.modelId ? (
          <button type="button" onClick={() => patch({ modelId: undefined })} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-ios-blue/[0.12] px-3 text-ios-footnote font-medium text-ios-blue">
            <span className="max-w-[12rem] truncate">{toSimplified(facets?.models?.find((m) => m.value === query.modelId)?.label ?? query.modelId)}</span>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className={cn("min-h-0 flex-1 overflow-y-auto px-4", multi ? "pb-24" : "pb-6")}>
        <StatusLine loading={loading && entries.length === 0} error={error && entries.length === 0 ? error : null} onRetry={() => search(query)} />
        {!loading && !error && entries.length === 0 ? (
          <EmptyBlock title={hasAnyFilter ? "没有符合条件的记录" : "还没有生成记录"} hint={hasAnyFilter ? "换个关键词，或清掉筛选再看看" : "去对话里生成第一张图，它会出现在这里"} />
        ) : null}
        {entries.length > 0 ? (
          <LibraryEntryGrid
            entries={entries}
            groupByDay
            selectionMode={pickerMode || multi}
            selectedIds={selectedForGrid}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onLoadMore={loadMore}
            onOpen={openEntry}
            onToggleSelect={onToggleSelect}
            onToggleStar={(id) => void toggleStar(id)}
            onBring={(e) => bringIntoChat(refFromHistoryEntry(e))}
          />
        ) : null}
      </div>

      {multi ? (
        <div role="region" aria-label="多选清理操作栏" className="lg-sheet animate-lg-appear absolute inset-x-4 bottom-4 z-20 flex items-center justify-between gap-2 overflow-hidden rounded-[20px] !bg-white/[0.96] p-3.5 backdrop-blur-xl">
          <SpecularEdge />
          <p className="text-ios-subhead font-medium text-black/80">{selected.size > 0 ? `已选 ${selected.size} 条` : "点选要清理的记录"}</p>
          <div className="flex gap-2">
            <button type="button" className={cn(SOFT_BTN, "h-10 px-4")} onClick={() => { setMulti(false); setSelected(new Set()); }}>退出</button>
            <button type="button" disabled={selected.size === 0} className={cn(PRIMARY_BTN, "h-10 px-4")} onClick={() => setConfirmDelete([...selected])}>删除</button>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <ConfirmDeleteSheet
          title={`删除 ${confirmDelete.length} 条生成记录？`}
          description="删除后不可恢复；已加入资产合集的引用不受影响。"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void doDelete()}
        />
      ) : null}
      {lineage ? <LineageDrawer host={entryToLineageView(lineage)} hostKindLabel="生成记录" onClose={() => setLineage(null)} onJump={() => false} /> : null}
    </div>
  );
}
