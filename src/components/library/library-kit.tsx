"use client";

// 资料库统一件：搜索框、图标钮、筛选条、瓦片网格、详情骨架、面板头上下文。
// 全部取自侧栏/顶栏同一套数值（h-11 触控、rounded-[14px] 行、black/[0.05] 内嵌面、
// 小标题 subhead 600 black/45），三个面板与五种详情只准用这里的件，不再各画各的。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, Pause, Play, Search, Workflow, X } from "lucide-react";
import { beginAssetDrag, endAssetDrag, FLY_SOURCE_ATTR } from "@/lib/library/asset-drag";
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { cn } from "@/lib/utils";
import { AudioWave } from "./audio-wave";
import { MediaThumb } from "./library-ui";

/* ─────────────── 面板头上下文：详情页把「返回」交给面板头，不再另起一行 ─────────────── */

export interface LibraryDetailHeader {
  title: string;
  onBack: () => void;
}

export interface LibraryChrome {
  /** 面板够宽（≥ 760px）：详情走左右分栏、对话走主从双栏。 */
  wide: boolean;
  setDetail: (d: LibraryDetailHeader | null) => void;
  /** 桌面面板头里的「搜索＋筛选」插槽；手机/未挂载为 null（工具就地渲染在内容区）。 */
  toolSlot: HTMLElement | null;
}

const ChromeCtx = createContext<LibraryChrome>({ wide: true, setDetail: () => undefined, toolSlot: null });
export const LibraryChromeProvider = ChromeCtx.Provider;
export const useLibraryChrome = (): LibraryChrome => useContext(ChromeCtx);

/** 详情页挂上它：面板头左侧变成「‹ 上一级」、中间显示标题；离开时自动还原。 */
export function useDetailHeader(d: LibraryDetailHeader | null): void {
  const { setDetail } = useLibraryChrome();
  const backRef = useRef<(() => void) | null>(d?.onBack ?? null);
  backRef.current = d?.onBack ?? null;
  const open = d !== null;
  const title = d?.title ?? "";
  useEffect(() => {
    if (!open) return;
    setDetail({ title, onBack: () => backRef.current?.() });
    return () => setDetail(null);
  }, [open, title, setDetail]);
}

/** 把「搜索＋筛选」放进面板头（桌面第一行右侧）；没有插槽（手机）时就地渲染。 */
export function HeaderTools({ children, inlineClassName }: { children: ReactNode; inlineClassName?: string }) {
  const { toolSlot } = useLibraryChrome();
  if (toolSlot) return createPortal(<div className="flex min-w-0 flex-1 items-center justify-end gap-1">{children}</div>, toolSlot);
  return <div className={cn("flex items-center gap-2", inlineClassName)}>{children}</div>;
}

/* ─────────────── 工具条 ─────────────── */

export function LibSearch({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="flex h-10 w-full min-w-0 flex-1 items-center gap-2 rounded-xl bg-black/[0.05] px-3 transition-shadow focus-within:ring-2 focus-within:ring-ring/25 sm:h-11 [[data-library-surface=desktop]_&]:h-10 [[data-library-surface=desktop]_&]:max-w-[15rem]">
      <Search className="h-4 w-4 shrink-0 text-black/45" aria-hidden="true" />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-black/40"
      />
      {value ? (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onChange("")}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/[0.08] text-black/55 transition-colors hover:bg-black/[0.14]"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

export function LibIconButton({
  label,
  active,
  dot,
  onClick,
  children,
  expanded,
}: {
  label: string;
  active?: boolean;
  dot?: boolean;
  onClick: () => void;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={expanded === undefined ? active : undefined}
      aria-expanded={expanded}
      onClick={onClick}
      className={cn(
        "relative flex h-10 w-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 active:scale-95",
        active ? "bg-ios-blue/[0.12] text-ios-blue" : "text-black/55 hover:bg-black/[0.06] hover:text-black/85",
      )}
    >
      {children}
      {dot ? <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-ios-blue ring-2 ring-white" aria-hidden="true" /> : null}
    </button>
  );
}

/** 横向筛选条：右缘渐隐提示可滑，不出滚动条。 */
export function ChipRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {children}
      <span className="w-3 shrink-0" aria-hidden="true" />
    </div>
  );
}

export function ChipDivider() {
  return <span className="h-5 w-px shrink-0 bg-black/[0.10]" aria-hidden="true" />;
}

/**
 * 下拉小面板（合集 / 筛选）：桌面＝玻璃 sheet 锚在工具条下；手机（≤767px）＝贴底半屏面板，
 * 带遮罩和「完成」，不再靠写死的 top 偏移去对工具条（手机上工具条高度不定，偏移必错位）。
 */
export function Popover({
  label,
  className,
  children,
  onClose,
}: {
  label: string;
  className?: string;
  children: ReactNode;
  /** 给了＝手机上出遮罩与「完成」钮，点遮罩／完成关闭。 */
  onClose?: () => void;
}) {
  return (
    <>
      {onClose ? (
        <button type="button" tabIndex={-1} aria-label="关闭" onClick={onClose} className="fixed inset-0 z-[88] cursor-default bg-black/30 md:hidden" />
      ) : null}
      <div
        role="dialog"
        aria-label={label}
        className={cn(
          "lg-sheet animate-lg-appear absolute z-30 flex w-[calc(100%-2rem)] flex-col sm:w-80 gap-3.5 overflow-hidden rounded-[18px] !bg-white/[0.96] p-4 backdrop-blur-xl",
          className,
          onClose &&
            "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:left-0 max-md:right-0 max-md:top-auto max-md:z-[90] max-md:max-h-[72dvh] max-md:w-full max-md:overflow-y-auto max-md:rounded-b-none max-md:rounded-t-[22px] max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]",
        )}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px rounded-t-[inherit] bg-gradient-to-r from-transparent via-white to-transparent opacity-80" aria-hidden="true" />
        {onClose ? (
          <div className="flex items-center justify-between md:hidden">
            <p className="text-ios-body font-semibold text-black/85">{label}</p>
            <button type="button" onClick={onClose} className="h-10 cursor-pointer rounded-full px-3 text-ios-subhead font-medium text-ios-blue">
              完成
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </>
  );
}

export function PopoverGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-ios-footnote font-semibold text-black/45">{title}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/* ─────────────── 瓦片 ─────────────── */

export function SectionHeading({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h2 className="flex items-baseline gap-1.5 px-0.5 pb-2 pt-5 text-ios-subhead font-semibold text-black/45">
      {children}
      {count !== undefined ? <span className="tabular-nums text-ios-footnote font-normal text-black/35">{count}</span> : null}
    </h2>
  );
}

export function TileGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] sm:gap-3", className)}>
      {children}
    </div>
  );
}

export type TileKind = "image" | "video" | "audio" | "3d" | "workflow";

/** 全局只让一路在播：新的开播先停掉上一路。 */
let stopActivePlayer: (() => void) | null = null;

/** 瓦片上的试听/试看：悬停（鼠标）自动播，播放钮点一下常驻播放（触屏靠它），离开/再点停并回到开头。 */
function useTilePlayback(kind: TileKind | undefined, url: string | null | undefined) {
  const playable = (kind === "video" || kind === "audio") && Boolean(url);
  const [hover, setHover] = useState(false);
  const [sticky, setSticky] = useState(false);
  const [progress, setProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playing = playable && (hover || sticky);

  const stop = useCallback(() => {
    setHover(false);
    setSticky(false);
  }, []);

  useEffect(() => {
    if (!playing || !url) return;
    stopActivePlayer?.();
    stopActivePlayer = stop;
    let cleanup = () => undefined as void;
    if (kind === "video") {
      const v = videoRef.current;
      if (v) {
        v.muted = !sticky;
        v.currentTime = 0;
        void v.play().catch(() => undefined);
        cleanup = () => {
          v.pause();
          v.currentTime = 0;
        };
      }
    } else {
      const a = new Audio();
      a.preload = "auto";
      a.src = url;
      audioRef.current = a;
      const onTime = () => setProgress(a.duration > 0 ? a.currentTime / a.duration : 0);
      const onEnd = () => stop();
      a.addEventListener("timeupdate", onTime);
      a.addEventListener("ended", onEnd);
      void a.play().catch(() => undefined);
      cleanup = () => {
        a.removeEventListener("timeupdate", onTime);
        a.removeEventListener("ended", onEnd);
        a.pause();
        a.removeAttribute("src");
        a.load();
        audioRef.current = null;
        setProgress(0);
      };
    }
    return () => {
      cleanup();
      if (stopActivePlayer === stop) stopActivePlayer = null;
    };
  }, [playing, url, kind, stop, sticky]);

  useEffect(
    () => () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    },
    [],
  );

  const pointerHandlers = playable
    ? {
        onPointerEnter: (e: React.PointerEvent) => {
          if (e.pointerType !== "mouse") return;
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
          hoverTimer.current = setTimeout(() => setHover(true), 180);
        },
        onPointerLeave: (e: React.PointerEvent) => {
          if (e.pointerType !== "mouse") return;
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
          setHover(false);
        },
      }
    : {};
  return { playable, playing, sticky, progress, videoRef, pointerHandlers, toggleSticky: () => setSticky((v) => !v) };
}

export function Tile({
  label,
  onClick,
  picked = false,
  selectable = false,
  title,
  sub,
  kind,
  media,
  playUrl,
  dragRef,
  starred,
  onToggleStar,
  onBring,
}: {
  label: string;
  onClick: () => void;
  picked?: boolean;
  selectable?: boolean;
  /** 带标题＝底部渐变字幕（作品/角色这类无法一眼认出的实体）。 */
  title?: string;
  sub?: string;
  kind?: TileKind;
  media: ReactNode;
  /** 影片/音频的媒体地址：给了就能在瓦片上悬停试播；音频瓦片的封面是它自己的波形。 */
  playUrl?: string | null;
  /** 给了就能把这块瓦片拖进聊天区（作为超级附件带入）。 */
  dragRef?: AgentAssetRefPayload;
  /** undefined＝不显示星标；true/false＝显示（未标星只在 hover 出现）。 */
  starred?: boolean;
  onToggleStar?: () => void;
  onBring?: () => void;
}) {
  const play = useTilePlayback(kind, playUrl);
  const KindIcon = kind === "workflow" ? Workflow : null;
  const dragProps = dragRef
    ? {
        draggable: true,
        onDragStart: (e: React.DragEvent<HTMLElement>) => beginAssetDrag(e, dragRef),
        onDragEnd: endAssetDrag,
      }
    : {};
  const body =
    play.playable && kind === "video" ? (
      <video ref={play.videoRef} src={playUrl ?? undefined} muted loop playsInline preload="metadata" className="h-full w-full bg-black object-cover" />
    ) : play.playable && kind === "audio" ? (
      <div className="flex h-full w-full flex-col justify-end bg-ios-purple/[0.07] px-3.5 pb-12 pt-6">
        <AudioWave url={playUrl} progress={play.progress} className="h-[52%] min-h-[2.5rem]" />
      </div>
    ) : (
      media
    );
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selectable ? picked : undefined}
      {...{ [FLY_SOURCE_ATTR]: "" }}
      {...dragProps}
      {...play.pointerHandlers}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "group relative aspect-square cursor-pointer touch-manipulation overflow-hidden rounded-[16px] bg-black/[0.05] outline-none transition-[transform,box-shadow] duration-200 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-ring/40",
        picked && "ring-[3px] ring-ios-blue",
      )}
    >
      {body}
      {title ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 via-black/25 to-transparent px-3 pb-2.5 pt-10">
          <p className="truncate text-ios-footnote font-medium text-white">{title}</p>
          {sub ? <p className="truncate text-ios-caption1 text-white/75">{sub}</p> : null}
        </div>
      ) : null}
      {KindIcon && !title ? (
        <span className="pointer-events-none absolute bottom-2 left-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-white" aria-hidden="true">
          <KindIcon className="h-3 w-3" />
        </span>
      ) : null}
      {play.playable ? (
        <button
          type="button"
          aria-label={play.sticky ? "暂停" : kind === "audio" ? "试听" : "试看"}
          aria-pressed={play.sticky}
          onClick={(e) => {
            e.stopPropagation();
            play.toggleSticky();
          }}
          className="absolute bottom-1.5 left-1.5 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {play.playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="h-4 w-4 translate-x-px" fill="currentColor" />}
        </button>
      ) : null}
      {selectable ? (
        <span className="absolute right-2 top-2 z-10">
          <span
            aria-hidden="true"
            className={cn(
              "flex h-6 w-6 items-center justify-center rounded-full border-2 text-white transition-colors",
              picked ? "border-ios-blue bg-ios-blue" : "border-white bg-black/30",
            )}
          >
            {picked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
          </span>
        </span>
      ) : (
        <>
          {starred !== undefined && onToggleStar ? (
            <button
              type="button"
              aria-label={starred ? "移出资产" : "星标入资产"}
              onClick={(e) => {
                e.stopPropagation();
                onToggleStar();
              }}
              className={cn(
                "absolute right-1.5 top-1.5 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/35 text-white transition-opacity hover:bg-black/50 focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/40 max-sm:pointer-events-none",
                starred ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              <StarGlyph filled={starred} />
            </button>
          ) : null}
          {onBring ? (
            <button
              type="button"
              aria-label="带入当前对话"
              onClick={(e) => {
                e.stopPropagation();
                onBring();
              }}
              className="absolute bottom-2 right-2 z-10 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-white px-3 text-ios-footnote font-medium text-black/80 opacity-0 shadow-[0_2px_8px_rgba(0,0,0,0.18)] transition-opacity hover:text-ios-blue focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 group-hover:opacity-100 max-sm:hidden"
            >
              带入
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function StarGlyph({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true" fill={filled ? "#FFB300" : "none"} stroke={filled ? "#FFB300" : "currentColor"} strokeWidth={2} strokeLinejoin="round">
      <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1L3.2 9.6l6.1-.8L12 3.2z" />
    </svg>
  );
}

export function TileMedia({ url, mediaType }: { url?: string | null; mediaType?: "image" | "video" | "audio" | "3d" }) {
  return <MediaThumb url={url} mediaType={mediaType} className="h-full w-full rounded-none" />;
}

export function TileSkeleton({ count = 6 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="aspect-square animate-pulse rounded-[16px] bg-black/[0.05]" aria-hidden="true" />
      ))}
    </>
  );
}

/** 文本行（配方）：行内嵌面，无描边无阴影。 */
export function TextRow({
  title,
  body,
  picked,
  selectable,
  onClick,
  onBring,
  dragRef,
}: {
  title: string;
  body: string;
  picked: boolean;
  selectable: boolean;
  onClick: () => void;
  onBring?: () => void;
  dragRef?: AgentAssetRefPayload;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selectable ? picked : undefined}
      {...{ [FLY_SOURCE_ATTR]: "" }}
      {...(dragRef ? { draggable: true, onDragStart: (e: React.DragEvent<HTMLElement>) => beginAssetDrag(e, dragRef), onDragEnd: endAssetDrag } : {})}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "group relative flex cursor-pointer items-start gap-3 rounded-[14px] bg-black/[0.04] px-3.5 py-3 outline-none transition-colors hover:bg-black/[0.07] focus-visible:ring-2 focus-visible:ring-ring/40",
        picked && "ring-[3px] ring-ios-blue",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-ios-subhead font-medium text-black/85">{title}</p>
        <p className="mt-0.5 line-clamp-2 text-ios-footnote leading-relaxed text-black/50">{body}</p>
      </div>
      {selectable ? (
        <span aria-hidden="true" className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-white", picked ? "border-ios-blue bg-ios-blue" : "border-black/20")}>
          {picked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
        </span>
      ) : onBring ? (
        <button
          type="button"
          aria-label="带入当前对话"
          onClick={(e) => {
            e.stopPropagation();
            onBring();
          }}
          className="h-8 shrink-0 cursor-pointer rounded-full bg-white px-3 text-ios-footnote font-medium text-black/80 shadow-[0_1px_4px_rgba(0,0,0,0.12)] transition-colors hover:text-ios-blue focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          带入
        </button>
      ) : null}
    </div>
  );
}

/* ─────────────── 详情骨架 ─────────────── */

/** 左舞台 + 右信息栏（宽），上舞台 + 下信息 + 底部动作条（窄）。 */
export function DetailShell({
  stage,
  aside,
  actions,
}: {
  /** null＝没有媒体可展示（配方/纯文字）：退成居中的单栏。 */
  stage: ReactNode | null;
  aside: ReactNode;
  actions: ReactNode;
}) {
  const { wide } = useLibraryChrome();
  if (stage === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div className="mx-auto max-w-xl space-y-4 pt-2">{aside}</div>
        </div>
        <div className="shrink-0 border-t border-black/[0.05] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto max-w-xl">{actions}</div>
        </div>
      </div>
    );
  }
  if (wide) {
    return (
      <div className="flex min-h-0 flex-1 gap-4 px-4 pb-4">
        <div data-fly-stage="" className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[20px] bg-black/[0.04]">{stage}</div>
        <aside className="flex min-h-0 w-[21rem] shrink-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">{aside}</div>
          <div className="shrink-0 pt-3">{actions}</div>
        </aside>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <div data-fly-stage="" className="relative flex min-h-[14rem] items-center justify-center overflow-hidden rounded-[20px] bg-black/[0.04]">{stage}</div>
        <div className="pt-4">{aside}</div>
      </div>
      <div className="shrink-0 border-t border-black/[0.05] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{actions}</div>
    </div>
  );
}

/** 舞台里的媒体：宽版铺满舞台 contain，窄版自然高度封顶 46vh。 */
export function StageMedia({
  url,
  mediaType,
  alt = "",
}: {
  url?: string | null;
  mediaType?: "image" | "video" | "audio" | "3d";
  alt?: string;
}) {
  const { wide } = useLibraryChrome();
  const fill = wide ? "absolute inset-0 h-full w-full object-contain" : "max-h-[46vh] w-full object-contain";
  if (!url) return <TileMedia mediaType={mediaType} />;
  if (mediaType === "video") return <video key={url} src={url} controls playsInline className={cn(fill, "bg-black")} />;
  if (mediaType === "audio")
    return (
      <div className={cn("flex flex-col items-center justify-center gap-4 p-6", wide ? "absolute inset-0" : "w-full")}>
        <AudioWave url={url} className="h-24 w-full max-w-sm" />
        <audio key={url} src={url} controls className="w-full max-w-sm" />
      </div>
    );
  if (mediaType === "3d") return <TileMedia mediaType="3d" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} className={fill} />;
}

export function DetailTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <h2 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] text-black/90">{children}</h2>
      {sub ? <p className="mt-1 text-ios-footnote text-black/45">{sub}</p> : null}
    </div>
  );
}

export function DetailProse({ children }: { children: ReactNode }) {
  return <p className="whitespace-pre-wrap break-words text-ios-subhead leading-[1.55] text-black/75">{children}</p>;
}

export function MetaList({ rows }: { rows: ReadonlyArray<readonly [string, ReactNode]> }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (shown.length === 0) return null;
  return (
    <dl className="divide-y divide-black/[0.05]">
      {shown.map(([k, v]) => (
        <div key={k} className="flex min-h-11 items-center justify-between gap-4 text-ios-subhead">
          <dt className="shrink-0 text-black/45">{k}</dt>
          <dd className="min-w-0 truncate text-right text-black/80">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const BTN_PRIMARY_LG =
  "inline-flex h-11 w-full cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-full bg-[#2d3142] px-5 text-ios-subhead font-medium text-white shadow-[0_8px_20px_rgba(45,49,66,0.14)] transition-all duration-200 hover:bg-[#272b39] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:bg-[#bcc2ca] disabled:shadow-none";
export const BTN_SOFT_LG =
  "inline-flex h-11 min-w-0 flex-1 cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-full bg-black/[0.05] px-4 text-ios-subhead font-medium text-black/80 transition-colors hover:bg-black/[0.09] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50";

export function EmptyBlock({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-16 text-center">
      <p className="text-ios-body font-semibold text-black/70">{title}</p>
      {hint ? <p className="max-w-xs text-ios-subhead text-black/45">{hint}</p> : null}
    </div>
  );
}

/** 行内选材圈（列表行里用，浅底）。瓦片上的选材圈在 Tile 内自带。 */
export function PickCircle({ picked }: { picked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex h-6 w-6 items-center justify-center rounded-full border-2 text-white transition-colors", picked ? "border-ios-blue bg-ios-blue" : "border-black/20")}
    >
      {picked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

/** 与全站 .style-chip 同款，供非 library-ui 引用处使用。 */
export function FilterChipLg({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn("style-chip", active && "active")}>
      {children}
    </button>
  );
}
