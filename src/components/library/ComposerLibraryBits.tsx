"use client";

// Composer 侧两件：「+」菜单（上传本机附件 / 上传创作资产 / 导入剧本）与超级附件胶囊行。
import { useEffect, useRef, useState } from "react";
import { FileText, FolderOpen, Paperclip, X } from "lucide-react";
import { useLibraryState } from "@/hooks/use-library";
import { openPicker, removeLibraryRef, setLibraryRefMode } from "@/lib/library/library-store";
import { cn } from "@/lib/utils";
import { SpecularEdge } from "./library-ui";

export function ComposerPlusMenu({
  onPickLocal,
  onPickScript,
  onClose,
}: {
  onPickLocal: () => void;
  onPickScript: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  const item = "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[12px] px-3 text-left text-ios-footnote text-foreground/85 transition-colors hover:bg-black/[0.06]";
  return (
    <div ref={ref} role="menu" aria-label="添加素材" className="lg-sheet absolute bottom-full left-0 z-50 mb-1.5 w-52 overflow-hidden rounded-[18px] p-1.5">
      <SpecularEdge />
      <button type="button" role="menuitem" className={item} onClick={() => { onClose(); onPickLocal(); }}>
        <Paperclip className="h-4 w-4 text-foreground/55" aria-hidden="true" />上传本机附件
      </button>
      <button type="button" role="menuitem" className={item} onClick={() => { onClose(); openPicker("asset"); }}>
        <FolderOpen className="h-4 w-4 text-ios-blue" aria-hidden="true" />上传创作资产
      </button>
      <button type="button" role="menuitem" className={item} onClick={() => { onClose(); onPickScript(); }}>
        <FileText className="h-4 w-4 text-foreground/55" aria-hidden="true" />导入剧本
      </button>
    </div>
  );
}

/** 超级附件胶囊：缩略图＋标题＋「完整上下文 / 仅素材」切换＋移除。 */
export function LibraryRefChips() {
  const { refs } = useLibraryState();
  const [openFor, setOpenFor] = useState<string | null>(null);
  if (refs.length === 0) return null;
  return (
    <div className="mb-1 flex flex-wrap gap-1.5" aria-label="已带入的资料库素材">
      {refs.map((r) => {
        const thumbable = r.url && (r.mediaType === "image" || (!r.mediaType && r.kind === "character_card"));
        return (
          <span key={r.refId} className="relative inline-flex max-w-[15rem] items-center gap-1.5 rounded-full bg-[rgba(120,120,128,0.08)] h-9 pl-1 pr-1.5 text-ios-footnote text-foreground/75" data-library-chip={r.kind} data-library-chip-id={r.refId}>
            {thumbable ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={r.url} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            ) : r.mediaType === "video" && r.url ? (
              <video src={r.url} muted playsInline preload="metadata" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/80 text-ios-blue"><FolderOpen className="h-3 w-3" aria-hidden="true" /></span>
            )}
            <span className="min-w-0 truncate" title={r.title}>{r.title}</span>
            <button
              type="button"
              onClick={() => setOpenFor(openFor === r.refId ? null : r.refId)}
              className={cn("shrink-0 cursor-pointer rounded-full px-2 py-1 text-ios-caption1 font-medium transition-colors", r.contextMode === "full" ? "bg-white/75 text-ios-blue" : "bg-black/[0.06] text-foreground/60")}
              aria-label="切换上下文模式"
            >
              {r.contextMode === "full" ? "完整" : "仅素材"}
            </button>
            <button type="button" onClick={() => removeLibraryRef(r.refId)} aria-label={`移除 ${r.title}`} className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/45 hover:bg-black/10">
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
            {openFor === r.refId ? (
              <span role="menu" className="lg-sheet absolute bottom-full left-0 z-50 mb-1 w-56 overflow-hidden rounded-[18px] p-1.5">
                <SpecularEdge />
                {([
                  ["full", "完整上下文", "继承来历与原提示词，可让助理读取当时设定"],
                  ["media_only", "仅作素材", "只把图/视频当视觉参考，不带来历"],
                ] as const).map(([m, label, hint]) => (
                  <button key={m} type="button" role="menuitemradio" aria-checked={r.contextMode === m} onClick={() => { setLibraryRefMode(r.refId, m); setOpenFor(null); }} className={cn("block w-full cursor-pointer rounded-[12px] px-2.5 py-1.5 text-left hover:bg-[rgba(120,120,128,0.08)]", r.contextMode === m && "bg-ios-blue/[0.08]")}>
                    <span className="block text-ios-footnote font-medium">{label}</span>
                    <span className="block text-ios-caption1 text-foreground/50">{hint}</span>
                  </button>
                ))}
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
