// 资料库「拖进聊天区 / 飞入输入框」的共用件（浏览器端）。
//  - 拖拽协议：dataTransfer 里放一个自定义 MIME（值＝AgentAssetRefPayload 的 JSON），聊天区的 drop 靶只认它，
//    本机文件拖入仍走 Composer 原有的文件上传，两条路互不干扰。
//  - 飞入动画：点「带入」时，把源瓦片的克隆从原位置飞到输入框的附件胶囊位置（WAAPI，尊重 reduced-motion）。
import type { DragEvent as ReactDragEvent } from "react";
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";

export const ASSET_DRAG_MIME = "application/x-eimu-asset-ref";

/** 瓦片 / 详情舞台等「飞入起点」的标记属性。 */
export const FLY_SOURCE_ATTR = "data-fly-source";

export function hasAssetDrag(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  return Array.from(dt.types ?? []).includes(ASSET_DRAG_MIME);
}

export function readDraggedAsset(dt: DataTransfer | null | undefined): AgentAssetRefPayload | null {
  if (!dt) return null;
  try {
    const raw = dt.getData(ASSET_DRAG_MIME);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<AgentAssetRefPayload>;
    return v && typeof v.refId === "string" && typeof v.kind === "string" && typeof v.title === "string" ? (v as AgentAssetRefPayload) : null;
  } catch {
    return null;
  }
}

/** 拖拽起点：写协议数据，并用瓦片本体当拖影（缩略图跟手）。 */
export function beginAssetDrag(e: ReactDragEvent<HTMLElement>, ref: AgentAssetRefPayload): void {
  const dt = e.dataTransfer;
  dt.effectAllowed = "copy";
  dt.setData(ASSET_DRAG_MIME, JSON.stringify(ref));
  dt.setData("text/plain", ref.title);
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  if (r.width > 0) dt.setDragImage(el, Math.min(e.clientX - r.left, r.width), Math.min(e.clientY - r.top, r.height));
  if (typeof document !== "undefined") document.documentElement.setAttribute("data-library-dragging", "1");
}

export function endAssetDrag(): void {
  if (typeof document !== "undefined") document.documentElement.removeAttribute("data-library-dragging");
}

// —— 飞入动画 ————————————————————————————————————————————

let lastPointerTarget: Element | null = null;
let tracking = false;

/** 记录最近一次按下的元素：bringIntoChat 靠它找到「从哪儿飞」，调用点不用改签名。 */
export function ensureFlySourceTracking(): void {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  document.addEventListener(
    "pointerdown",
    (e) => {
      lastPointerTarget = e.target instanceof Element ? e.target : null;
    },
    true,
  );
}

function flySource(): Element | null {
  const t = lastPointerTarget;
  if (!t || !t.isConnected) return null;
  return (
    t.closest(`[${FLY_SOURCE_ATTR}]`) ??
    document.querySelector("[data-library-surface] [data-fly-stage]") ??
    t.closest("button") ??
    null
  );
}

const FLY_MS = 520;

/** 把源克隆飞向输入框里刚挂上的那颗胶囊；胶囊在落地前隐藏，落地后弹一下。 */
export function flyIntoChat(refId: string): void {
  if (typeof window === "undefined" || typeof Element.prototype.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const src = flySource();
  if (!src) return;
  const from = src.getBoundingClientRect();
  if (from.width < 8 || from.height < 8) return;

  // 等胶囊渲染出来再量目标（store 更新 → React 提交 → 两帧后必在 DOM 里）
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const chip = Array.from(document.querySelectorAll<HTMLElement>("[data-library-chip]")).find((c) => c.dataset.libraryChipId === refId);
      const target = chip ?? document.querySelector<HTMLElement>("[data-agent-composer]");
      if (!target) return;
      const to = target.getBoundingClientRect();
      if (to.width < 4 || to.height < 4) return;

      const clone = src.cloneNode(true) as HTMLElement;
      clone.removeAttribute("id");
      clone.setAttribute("aria-hidden", "true");
      clone.querySelectorAll("video").forEach((v) => {
        v.muted = true;
        v.pause();
      });
      Object.assign(clone.style, {
        position: "fixed",
        left: `${from.left}px`,
        top: `${from.top}px`,
        width: `${from.width}px`,
        height: `${from.height}px`,
        margin: "0",
        zIndex: "2147483000",
        pointerEvents: "none",
        transformOrigin: "top left",
        borderRadius: "16px",
        overflow: "hidden",
        boxShadow: "0 12px 32px rgba(0,0,0,0.22)",
        willChange: "transform, opacity",
      });
      document.body.appendChild(clone);
      if (chip) chip.style.opacity = "0";

      const sx = Math.max(0.05, Math.min(1, to.width / from.width));
      const sy = Math.max(0.05, Math.min(1, to.height / from.height));
      const dx = to.left - from.left;
      const dy = to.top - from.top;
      const anim = clone.animate(
        [
          { transform: "translate(0px,0px) scale(1,1)", opacity: 1 },
          { transform: `translate(${dx * 0.55}px,${dy * 0.55 - 28}px) scale(${(1 + sx) / 2},${(1 + sy) / 2})`, opacity: 1, offset: 0.55 },
          { transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, opacity: 0.85 },
        ],
        { duration: FLY_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
      );
      const land = () => {
        clone.remove();
        if (chip && chip.isConnected) {
          chip.style.opacity = "";
          chip.animate([{ transform: "scale(0.92)" }, { transform: "scale(1.04)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" });
        }
      };
      anim.onfinish = land;
      anim.oncancel = land;
    }),
  );
}
