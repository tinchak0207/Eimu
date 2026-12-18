"use client";

// 资料库右侧玻璃面（PRD §二）：盖在常驻画布/模板舞台之上，画布 DOM 不卸载（无损往返）。
// 桌面：作为 .canvas-ws-overlay 的绝对定位子层；手机（≤767px）：portal 全屏抽屉。
// 左侧聊天面板始终可见可用——资料库是「借屏」，不是换页。
//
// 面板头只有一条：列表态＝[返回舞台] [资产｜生成历史｜对话历史] [选好了]；
// 进详情后左侧变「‹ 上一级」、中间换成标题——详情页不再自己画第二行返回。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, ChevronLeft, Clock, Layers, MessagesSquare, Sparkles, X } from "lucide-react";
import { useIsNarrow } from "@/hooks/use-is-narrow";
import { useLibraryState } from "@/hooks/use-library";
import { MAX_TURN_ATTACHMENTS } from "@/lib/library/asset-ref";
import { ensureFlySourceTracking } from "@/lib/library/asset-drag";
import { closeLibrary, dismissLibraryPulse, finishPicker, openLibrary, type LibraryTab } from "@/lib/library/library-store";
import { cn } from "@/lib/utils";
import { AssetsView } from "./AssetsView";
import { HistoryView } from "./HistoryView";
import { InspirationView } from "./InspirationView";
import { SessionsView } from "./SessionsView";
import { LibraryToast } from "./LibraryToast";
import { SpecularEdge } from "./library-ui";
import { LibraryChromeProvider, type LibraryDetailHeader } from "./library-kit";
import "@/components/history/history.css";
import "../mobile-nav/mobile-sidebar.css";
import "./library.css";

export const LIBRARY_TABS: ReadonlyArray<{ id: LibraryTab; label: string; Icon: typeof Layers }> = [
  { id: "asset", label: "资产", Icon: Layers },
  { id: "inspire", label: "灵感", Icon: Sparkles },
  { id: "history", label: "生成历史", Icon: Clock },
  { id: "chat", label: "对话历史", Icon: MessagesSquare },
];

/** 本机附件数由 Composer 写进 data 属性不现实；这里统一用 store 里 refs，本机附件占位 0（Composer 侧发送前再合计封顶）。 */
const LOCAL_COUNT = 0;
/** 面板宽度 ≥ 此值走双栏（详情左右分栏、对话主从）。 */
const WIDE_PX = 760;

function Tabs({ active, compact }: { active: LibraryTab | null; compact: boolean }) {
  return (
    <nav
      className={cn("inline-flex items-center gap-1", compact ? "h-11 min-w-0 flex-1" : "h-11")}
      role="tablist"
      aria-label="资料库分面"
    >
      {LIBRARY_TABS.map(({ id, label, Icon }) => {
        const on = active === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => openLibrary(id)}
            className={cn(
              "inline-flex h-9 cursor-pointer touch-manipulation items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-ios-footnote font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
              compact && "flex-1 px-1",
              on ? "bg-black/[0.07] font-semibold text-black/90" : "text-black/50 hover:bg-black/[0.04] hover:text-black/85",
            )}
          >
            {!compact ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

export function LibraryOverlaySurface({ stageLabel }: { stageLabel: string }) {
  const lib = useLibraryState();
  useEffect(() => ensureFlySourceTracking(), []);
  const narrow = useIsNarrow("(max-width: 767px)");
  const open = lib.activeTab !== null && lib.available && lib.ownerId !== null;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [detail, setDetailState] = useState<LibraryDetailHeader | null>(null);
  const [wide, setWide] = useState(true);
  const [toolSlot, setToolSlot] = useState<HTMLElement | null>(null);
  const setDetail = useCallback((d: LibraryDetailHeader | null) => setDetailState(d), []);
  const detailRef = useRef(detail);
  detailRef.current = detail;

  // 面板宽度驱动双栏：用面板自己的宽度，不用视口（工作站里面板只占右半）。
  useEffect(() => {
    const el = panelRef.current;
    if (!open || !el || typeof ResizeObserver === "undefined") return;
    const apply = () => setWide(el.clientWidth >= WIDE_PX);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, narrow]);

  // 切 tab 或收起＝详情上下文作废。
  useEffect(() => {
    setDetailState(null);
  }, [lib.activeTab, open]);

  // Esc＝逐层退：详情 → 列表 → 舞台；内部输入框/弹层自己处理 Esc 时会 stopPropagation。
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (detailRef.current) detailRef.current.onBack();
      else closeLibrary();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // 手机抽屉锁背景滚动。
  useEffect(() => {
    if (!open || !narrow) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, narrow]);

  const body = useMemo(() => {
    switch (lib.activeTab) {
      case "asset":
        return <AssetsView key={`${lib.ownerId}:${lib.openRevision}`} pickerMode={lib.pickerMode} localAttachCount={LOCAL_COUNT} />;
      case "inspire":
        return <InspirationView key={`${lib.ownerId}:${lib.openRevision}`} pickerMode={lib.pickerMode} localAttachCount={LOCAL_COUNT} />;
      case "history":
        return <HistoryView key={`${lib.ownerId}:${lib.openRevision}`} pickerMode={lib.pickerMode} localAttachCount={LOCAL_COUNT} />;
      case "chat":
        return <SessionsView key={`${lib.ownerId}:${lib.openRevision}`} pickerMode={lib.pickerMode} localAttachCount={LOCAL_COUNT} />;
      default:
        return null;
    }
  }, [lib.activeTab, lib.pickerMode, lib.ownerId, lib.openRevision]);

  const tabLabel = LIBRARY_TABS.find((t) => t.id === lib.activeTab)?.label ?? "";
  const pulse = lib.canvasPulse ? (
    <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-ios-blue ring-2 ring-white" aria-label="画布有新产物" />
  ) : null;
  const doneBtn = (
    <button
      type="button"
      onClick={finishPicker}
      className="inline-flex h-11 cursor-pointer touch-manipulation items-center gap-1.5 rounded-full bg-[#2d3142] px-5 text-ios-subhead font-medium text-white shadow-[0_8px_20px_rgba(45,49,66,0.14)] transition-all hover:bg-[#272b39] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
    >
      <Check className="h-4 w-4" aria-hidden="true" />
      选好了{lib.refs.length > 0 ? ` · ${lib.refs.length}` : ""}
    </button>
  );

  const header = narrow ? (
    <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-3">
      {detail ? (
        <>
          <button
            type="button"
            onClick={detail.onBack}
            aria-label={`返回${tabLabel}`}
            className="flex h-11 w-11 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full text-black/60 transition-colors hover:bg-black/[0.06] active:bg-black/[0.10] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <p className="min-w-0 flex-1 truncate text-ios-body font-semibold text-black/85">{detail.title}</p>
        </>
      ) : (
        <Tabs active={lib.activeTab} compact />
      )}
      <button
        type="button"
        onClick={closeLibrary}
        aria-label={`返回${stageLabel}`}
        className="relative flex h-11 w-11 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full text-black/60 transition-colors hover:bg-black/[0.06] active:bg-black/[0.10] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <X className="h-5 w-5" aria-hidden="true" />
        {pulse}
      </button>
    </header>
  ) : (
    <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-3">
      {detail ? (
        <button
          type="button"
          onClick={detail.onBack}
          className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-full pl-2 pr-3.5 text-ios-subhead font-medium text-black/65 transition-colors hover:bg-black/[0.05] hover:text-black/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          {tabLabel}
        </button>
      ) : (
        <button
          type="button"
          onClick={closeLibrary}
          aria-label={`返回${stageLabel}`}
          title={`返回${stageLabel}`}
          className="relative inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-black/60 transition-colors hover:bg-black/[0.06] hover:text-black/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          {pulse}
        </button>
      )}
      {detail ? (
        <p className="min-w-0 flex-1 truncate text-ios-body font-semibold text-black/85">{detail.title}</p>
      ) : (
        <>
          <Tabs active={lib.activeTab} compact={false} />
          <div ref={setToolSlot} className="flex min-w-0 flex-1 items-center" />
        </>
      )}
      {lib.pickerMode ? <div className="shrink-0">{doneBtn}</div> : null}
    </header>
  );

  const panel = open ? (
    <div
      ref={panelRef}
      role={narrow ? "dialog" : "region"}
      aria-label="资料库"
      aria-modal={narrow ? true : undefined}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        narrow
          ? "fixed inset-0 z-[80] bg-white pt-[env(safe-area-inset-top,0px)]"
          : "lg-card absolute bottom-3 left-0 right-0 top-1.5 z-30 rounded-[1.875rem] !border-black/[0.07] !shadow-[0_1px_2px_rgba(0,0,0,0.03),inset_0_1px_0_rgba(255,255,255,0.9)]",
      )}
      data-library-surface={narrow ? "mobile" : "desktop"}
    >
      <SpecularEdge />
      <LibraryChromeProvider value={{ wide: narrow ? false : wide, setDetail, toolSlot: narrow ? null : toolSlot }}>
        {header}
        {lib.pickerMode && !detail ? (
          <p className="shrink-0 px-5 pb-1 text-center text-ios-footnote text-black/45" role="status">
            点选要带入对话的素材、灵感或对话 · 已选 <b className="font-semibold text-ios-blue">{lib.refs.length}</b>/{MAX_TURN_ATTACHMENTS}
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </LibraryChromeProvider>
      {lib.pickerMode && narrow ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex justify-center">
          <div className="pointer-events-auto">{doneBtn}</div>
        </div>
      ) : null}
      {lib.canvasPulse && !narrow ? (
        <button
          type="button"
          onClick={() => {
            dismissLibraryPulse();
            closeLibrary();
          }}
          className="lg-sheet absolute bottom-4 left-4 z-40 flex cursor-pointer items-center gap-2.5 overflow-hidden rounded-full p-1.5 pr-4 transition hover:scale-[1.02]"
          aria-label="画布有新产物，点击回到画布查看"
        >
          <SpecularEdge />
          {lib.canvasPulse.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={lib.canvasPulse.thumb} alt="" className="h-10 w-10 rounded-full object-cover" />
          ) : (
            <span className="ml-2 h-2.5 w-2.5 animate-pulse rounded-full bg-ios-blue" />
          )}
          <span className="text-ios-footnote font-medium text-black/75">画布有新产物</span>
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <>
      {narrow && panel && typeof document !== "undefined" ? createPortal(panel, document.body) : panel}
      <LibraryToast />
    </>
  );
}
