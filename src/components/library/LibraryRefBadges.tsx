"use client";

// 历史气泡里的超级附件胶囊（只读）：缩略图＋标题＋模式小标。
import { FolderOpen } from "lucide-react";
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { cn } from "@/lib/utils";

export function LibraryRefBadges({ refs }: { refs: readonly AgentAssetRefPayload[] }) {
  return (
    <div className="mt-1.5 flex flex-wrap justify-end gap-1.5" data-library-badges="true">
      {refs.map((r) => (
        <span key={r.refId} className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-full bg-[rgba(120,120,128,0.08)] py-1 pl-1 pr-2 text-ios-caption1 text-foreground/75">
          {r.url && (r.mediaType === "image" || r.kind === "character_card") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.url} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" />
          ) : r.url && r.mediaType === "video" ? (
            <video src={r.url} muted playsInline preload="metadata" className="h-6 w-6 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/80 text-ios-blue"><FolderOpen className="h-3 w-3" aria-hidden="true" /></span>
          )}
          <span className="truncate" title={r.title}>{r.title}</span>
          <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-ios-caption2 font-medium", r.contextMode === "full" ? "bg-white/75 text-ios-blue" : "bg-black/[0.06] text-foreground/60")}>{r.contextMode === "full" ? "完整" : "仅素材"}</span>
        </span>
      ))}
    </div>
  );
}
