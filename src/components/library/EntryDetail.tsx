"use client";

// 单件媒体资产的原地详情（PRD §3.1-C）：留在右侧玻璃面内，不盖住左侧输入框。
// 「返回」归面板头；这里只有舞台（左/上）＋信息栏（右/下）＋底部动作条。
// 带入方式（完整上下文/仅素材）不再在此处二选一——输入框里的附件胶囊自带切换，来源只有一处。
import { useEffect, useMemo, useState } from "react";
import type { HistoryEntry } from "@/lib/media/history-types";
import { refFromHistoryEntry } from "@/lib/library/asset-ref";
import { imageHelpers } from "@/lib/media/image-helpers";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { cn } from "@/lib/utils";
import { DetailActions } from "./DetailActions";
import { DetailProse, DetailShell, MetaList, StageMedia, TileMedia, useDetailHeader } from "./library-kit";

interface EntryMediaItem {
  displayUrl: string;
  refUrl?: string;
  mediaType: "image" | "video" | "audio" | "3d";
}

function extractEntryMediaList(entry: HistoryEntry): EntryMediaItem[] {
  const out: EntryMediaItem[] = [];
  for (const r of entry.results ?? []) {
    if (r.videoUrl) {
      out.push({ displayUrl: r.videoUrl, refUrl: r.videoUrl, mediaType: "video" });
      continue;
    }
    if (r.audioUrl) {
      out.push({ displayUrl: r.audioUrl, refUrl: r.audioUrl, mediaType: "audio" });
      continue;
    }
    const raw = r.imageUrl ?? r.image;
    if (!raw) continue;
    const displayUrl = r.imageUrl ? r.imageUrl : raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`;
    const refUrl = !raw.startsWith("data:") ? raw : undefined;
    out.push({
      displayUrl,
      ...(refUrl ? { refUrl } : {}),
      mediaType: (r.mediaType as string | undefined) === "3d" ? "3d" : "image",
    });
  }
  return out;
}

function fmt(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function headline(entry: HistoryEntry): string {
  const p = (entry.prompt ?? "").trim();
  if (!p) return "生成记录";
  const first = toSimplified(p).split(/[\n。.!！?？]/)[0] ?? "";
  return first.length > 22 ? `${first.slice(0, 22)}…` : first || "生成记录";
}

export function EntryDetail({
  entry,
  onBack,
  onToggleStar,
  onShowLineage,
}: {
  entry: HistoryEntry;
  onBack: () => void;
  onToggleStar: (id: string) => void;
  onShowLineage?: (entry: HistoryEntry) => void;
}) {
  const mediaList = useMemo(() => extractEntryMediaList(entry), [entry]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [err, setErr] = useState("");
  useDetailHeader({ title: headline(entry), onBack });

  useEffect(() => {
    setSelectedIdx(0);
    setErr("");
  }, [entry.id]);

  const activeIdx = mediaList.length > 0 ? Math.min(selectedIdx, mediaList.length - 1) : 0;
  const activeMedia = mediaList[activeIdx] ?? null;

  const baseRef = refFromHistoryEntry(entry);
  const ref = activeMedia
    ? {
        ...baseRef,
        ...(mediaList.length > 1 ? { refId: `history:${entry.id}:${activeIdx}`, title: `${baseRef.title} #${activeIdx + 1}` } : {}),
        ...(activeMedia.refUrl ? { url: activeMedia.refUrl, mediaType: activeMedia.mediaType } : {}),
      }
    : baseRef;

  async function download() {
    if (!activeMedia) return;
    try {
      await imageHelpers.download(activeMedia.displayUrl, entry.modelId ?? "asset");
    } catch {
      setErr("下载失败，请稍后重试。");
    }
  }

  const size = (entry.workflow as { imageSize?: string } | undefined)?.imageSize;

  return (
    <DetailShell
      stage={
        activeMedia ? (
          <>
            <StageMedia url={activeMedia.displayUrl} mediaType={activeMedia.mediaType} />
            {mediaList.length > 1 ? (
              <div
                className="absolute inset-x-0 bottom-0 flex justify-center gap-2 bg-gradient-to-t from-black/35 to-transparent px-3 pb-3 pt-8"
                role="listbox"
                aria-label="同组输出成品"
              >
                {mediaList.map((m, idx) => (
                  <button
                    key={`${idx}-${m.displayUrl.slice(0, 32)}`}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIdx}
                    aria-label={`第 ${idx + 1} 版成品`}
                    onClick={() => setSelectedIdx(idx)}
                    className={cn(
                      "h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-[10px] bg-black/30 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
                      idx === activeIdx ? "ring-2 ring-white" : "opacity-70 hover:opacity-100",
                    )}
                  >
                    <TileMedia url={m.displayUrl} mediaType={m.mediaType} />
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : null
      }
      aside={
        <div className="space-y-4">
          <p className="text-ios-footnote text-black/45">{fmt(entry.generatedAt)}</p>
          {entry.prompt ? <DetailProse>{toSimplified(entry.prompt)}</DetailProse> : <p className="text-ios-subhead text-black/40">（无提示词）</p>}
          <MetaList rows={[["模型", entry.modelId], ["尺寸", size]]} />
          {err ? <p className="text-ios-footnote text-ios-red">{err}</p> : null}
        </div>
      }
      actions={
        <DetailActions
          contextRef={ref}
          starred={Boolean(entry.starred)}
          onToggleStar={() => onToggleStar(entry.id)}
          {...(activeMedia ? { onDownload: () => void download() } : {})}
          {...(onShowLineage ? { onLineage: () => onShowLineage(entry) } : {})}
        />
      }
    />
  );
}
