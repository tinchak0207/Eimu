"use client";

// 资料库面板共用的小件：媒体缩略、筛选胶囊、选材勾标、人话状态行、删除确认浮层。
import { useEffect, type ReactNode } from "react";
import { Box, Check, Film, Image as ImageIcon, Loader2, Music2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function SpecularEdge() {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-px rounded-t-[inherit] bg-gradient-to-r from-transparent via-white to-transparent opacity-80"
      aria-hidden="true"
    />
  );
}

export function MediaThumb({
  url,
  mediaType,
  className,
}: {
  url?: string | null;
  mediaType?: "image" | "video" | "audio" | "3d";
  className?: string;
}) {
  const base = cn("w-full rounded-[inherit] bg-[rgba(120,120,128,0.06)] object-cover", className);
  if (!url) {
    const EmptyIcon = mediaType === "video" ? Film : mediaType === "audio" ? Music2 : mediaType === "3d" ? Box : ImageIcon;
    return (
      <div className={cn(base, "flex items-center justify-center text-foreground/30")}>
        <EmptyIcon className="h-6 w-6" strokeWidth={1.6} aria-hidden="true" />
      </div>
    );
  }
  if (mediaType === "video") return <video src={url} muted playsInline preload="metadata" className={cn(base, "bg-black")} />;
  if (mediaType === "audio")
    return (
      <div className={cn(base, "flex items-center justify-center text-ios-purple")}>
        <Music2 className="h-7 w-7" aria-hidden="true" />
      </div>
    );
  if (mediaType === "3d")
    return (
      <div className={cn(base, "flex items-center justify-center text-foreground/45")}>
        <Box className="h-7 w-7" aria-hidden="true" />
      </div>
    );
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" loading="lazy" className={base} />;
}

export function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "style-chip shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
        active ? "active" : "!bg-transparent hover:!bg-black/[0.05]",
      )}
    >
      {children}
    </button>
  );
}

export function PickMark({ picked }: { picked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-6 w-6 items-center justify-center rounded-full border text-white transition-colors",
        picked ? "border-ios-blue bg-ios-blue" : "border-white/80 bg-black/25",
      )}
    >
      {picked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

export function StatusLine({
  loading,
  error,
  empty,
  onRetry,
}: {
  loading?: boolean;
  error?: string | null;
  empty?: string | null;
  onRetry?: () => void;
}) {
  if (loading)
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-ios-footnote text-foreground/50">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载…
      </p>
    );
  if (error)
    return (
      <p className="py-10 text-center text-ios-footnote text-ios-red">
        {error}
        {onRetry ? (
          <button type="button" onClick={onRetry} className="ml-2 cursor-pointer font-medium text-ios-blue">
            重试
          </button>
        ) : null}
      </p>
    );
  if (empty) return <p className="py-10 text-center text-ios-footnote text-foreground/45">{empty}</p>;
  return null;
}

export const SOFT_BTN =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[rgba(120,120,128,0.08)] px-4 text-ios-footnote font-medium text-foreground/80 transition-colors hover:bg-[rgba(120,120,128,0.14)] active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50";
export const PRIMARY_BTN =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#2d3142] px-4 text-ios-footnote font-medium text-white shadow-[0_8px_20px_rgba(45,49,66,0.12)] transition-all duration-200 hover:-translate-y-[1px] hover:bg-[#272b39] active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:bg-[#bcc2ca] disabled:hover:translate-y-0";

export function ConfirmDeleteSheet({
  title,
  description,
  confirmLabel = "确认删除",
  busy = false,
  onCancel,
  onConfirm,
}: {
  title: string;
  description?: string;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  return (
    <div
      className="lg-sheet animate-lg-appear absolute inset-x-4 bottom-4 z-30 overflow-hidden rounded-[20px] p-4"
      role="alertdialog"
      aria-label={title}
    >
      <SpecularEdge />
      <p className="text-ios-subhead font-medium text-foreground">{title}</p>
      {description ? <p className="mt-0.5 text-ios-caption1 text-foreground/55">{description}</p> : null}
      <div className="mt-3 flex gap-2">
        <button type="button" className={SOFT_BTN} disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          disabled={busy}
          className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ios-red px-4 text-ios-footnote font-semibold text-white transition-colors hover:opacity-90 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
