"use client";

// 对话面板左上角的资料库入口：一颗 44px 图标钮，一次点击直接开到「资产」。
// 资产 / 生成历史 / 对话历史的切换在面板头的分段控件里，入口不再先展开一排空按钮（原先第一下点击是「空点」）。
// 未登录、非工作站态一律不渲染（零残留）。
import { Layers } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useLibraryOwnerSync, useLibraryState } from "@/hooks/use-library";
import { closeLibrary, openLibrary } from "@/lib/library/library-store";

export function LibraryLauncher() {
  useLibraryOwnerSync();
  const { isLoggedIn } = useAuth();
  const lib = useLibraryState();

  if (!isLoggedIn || !lib.available || lib.ownerId === null) return null;

  const active = lib.activeTab !== null;

  return (
    <button
      type="button"
      data-library-launcher="top-left"
      aria-label="资料库"
      title="资料库：资产 · 灵感 · 生成历史 · 对话历史"
      aria-expanded={active}
      onClick={() => (active ? closeLibrary() : openLibrary("asset"))}
      className="relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/45 outline-none transition-colors hover:bg-ios-blue/[0.12] hover:text-foreground/75 active:scale-95 focus:outline-none focus-visible:bg-black/[0.06] aria-expanded:bg-black/[0.06] aria-expanded:text-foreground/80 touch-manipulation"
    >
      <Layers className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
      {lib.canvasPulse && !active ? <span className="absolute right-2.5 top-2.5 h-2 w-2 animate-pulse rounded-full bg-ios-blue ring-2 ring-white" aria-label="画布有新产物" /> : null}
    </button>
  );
}
