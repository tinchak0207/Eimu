"use client";

// 生成记录 → 瓦片网格（资产面、生成历史面共用）。可按日分组、无限滚动、选材/多选态。
import { useEffect, useMemo, useRef } from "react";
import { groupHistoryByDay, inferEntryKind } from "@/lib/media/history-types";
import type { HistoryEntry } from "@/lib/media/history-types";
import { primaryMedia, refFromHistoryEntry } from "@/lib/library/asset-ref";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { SectionHeading, Tile, TileGrid, TileMedia, TileSkeleton, type TileKind } from "./library-kit";

export interface LibraryEntryGridProps {
  entries: HistoryEntry[];
  groupByDay?: boolean;
  /** 选材或多选：瓦片点击＝勾选，不开详情。 */
  selectionMode: boolean;
  selectedIds: Set<string>;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onOpen: (entry: HistoryEntry) => void;
  onToggleSelect: (id: string) => void;
  /** 缺省＝不显示星标（资产面里全是已星标，星标只是噪音）。 */
  onToggleStar?: (id: string) => void;
  onBring?: (entry: HistoryEntry) => void;
}

function entryThumb(e: HistoryEntry): { url: string | null; mediaType: "image" | "video" | "audio" | "3d" } {
  const m = primaryMedia(e);
  if (m) return m;
  const r = e.results?.find((x) => x.imageUrl || x.image);
  const raw = r?.imageUrl ?? r?.image ?? null;
  const url = raw ? (raw.startsWith("data:") || raw.startsWith("http") || raw.startsWith("/") ? raw : `data:image/png;base64,${raw}`) : null;
  return { url, mediaType: "image" };
}

export function LibraryEntryGrid({
  entries,
  groupByDay = false,
  selectionMode,
  selectedIds,
  loadingMore,
  hasMore,
  onLoadMore,
  onOpen,
  onToggleSelect,
  onToggleStar,
  onBring,
}: LibraryEntryGridProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;
  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver((o) => o.some((i) => i.isIntersecting) && loadMoreRef.current(), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore]);

  const groups = useMemo(() => (groupByDay ? groupHistoryByDay(entries) : [{ bucket: "all", label: "", entries }]), [entries, groupByDay]);

  const tile = (e: HistoryEntry) => {
    const t = entryThumb(e);
    const kind: TileKind = inferEntryKind(e) === "workflow" ? "workflow" : t.mediaType;
    const label = e.prompt ? toSimplified(e.prompt).slice(0, 40) : "生成记录";
    return (
      <Tile
        key={e.id}
        label={label}
        kind={kind}
        picked={selectedIds.has(e.id)}
        selectable={selectionMode}
        onClick={() => (selectionMode ? onToggleSelect(e.id) : onOpen(e))}
        media={<TileMedia url={t.url} mediaType={t.mediaType} />}
        {...(kind === "video" || kind === "audio" ? { playUrl: t.url } : {})}
        dragRef={refFromHistoryEntry(e)}
        {...(onToggleStar ? { starred: Boolean(e.starred), onToggleStar: () => onToggleStar(e.id) } : {})}
        {...(onBring ? { onBring: () => onBring(e) } : {})}
      />
    );
  };

  return (
    <div>
      {groups.map((g, gi) => (
        <section key={g.bucket} aria-label={g.label || undefined} className={gi === 0 ? "[&>h2]:pt-1" : undefined}>
          {g.label ? <SectionHeading count={g.entries.length}>{g.label}</SectionHeading> : null}
          <TileGrid>{g.entries.map(tile)}</TileGrid>
        </section>
      ))}
      {hasMore ? <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" /> : null}
      {loadingMore ? (
        <TileGrid className="pt-3">
          <TileSkeleton count={4} />
        </TileGrid>
      ) : null}
    </div>
  );
}
