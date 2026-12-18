"use client";

import { Clapperboard, LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import { badgeLabel, type Surface } from "@/lib/timeline/workspace-state";

const SEGMENTS: ReadonlyArray<{ id: Surface; label: string; Icon: typeof LayoutGrid }> = [
  { id: "canvas", label: "画布", Icon: LayoutGrid },
  { id: "timeline", label: "时间轴", Icon: Clapperboard },
];

/**
 * 工作面切换钮：右侧舞台左上角的胶囊分段控件（PRD 3.1）。
 * 角标只显示数字（3.2）：agent 在没显示的那一侧每回合改动一次 +1，切过去清零。
 * 分段样式与资料库分面 Tabs 同一配方（逐字对齐 LibraryOverlaySurface 的 tab 类名）。
 */
export function SurfaceSwitch({
  surface,
  badge,
  onSwitch,
}: {
  surface: Surface;
  badge: Record<Surface, number>;
  onSwitch: (s: Surface) => void;
}) {
  return (
    <nav
      role="tablist"
      aria-label="工作面"
      className="lg-float pointer-events-auto inline-flex h-11 items-center gap-1 rounded-full px-1"
    >
      {SEGMENTS.map(({ id, label, Icon }) => {
        const on = surface === id;
        const n = badgeLabel(badge[id]);
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSwitch(id)}
            className={cn(
              "relative inline-flex h-9 cursor-pointer touch-manipulation items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-ios-footnote font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
              on ? "bg-black/[0.07] font-semibold text-black/90" : "text-black/50 hover:bg-black/[0.04] hover:text-black/85",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
            {n ? (
              <span
                aria-label={`${n} 处新修改`}
                className="timeline-badge-pop absolute -right-0.5 -top-0.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-destructive px-1 text-[0.6875rem] font-semibold leading-none text-destructive-foreground ring-2 ring-white"
              >
                {n}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
