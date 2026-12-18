"use client";

export const LIBRARY_CANVAS_ACTIONS = [
  "canvas_asset_approve", "canvas_asset_reject", "canvas_asset_replace", "canvas_asset_regenerate",
  "canvas_shot_approve", "canvas_shot_reject", "canvas_assets_export", "canvas_shots_export", "canvas_mount_sync",
] as const;
export type LibraryCanvasActionName = typeof LIBRARY_CANVAS_ACTIONS[number];
export interface LibraryCanvasAction {
  operationId: string;
  ownerId: number;
  projectId: string;
  action: LibraryCanvasActionName;
  params: Record<string, unknown>;
}
export interface LibraryCanvasResult {
  status: "completed" | "partial" | "failed" | "unavailable" | "unknown";
  evidence?: unknown;
  error?: string;
}
const EVENT = "eimu:library-canvas-action";
type Detail = LibraryCanvasAction & { resolve: (result: LibraryCanvasResult) => void };

/** A mounted canvas must explicitly claim the exact owner and project. */
export function dispatchLibraryCanvasAction(action: LibraryCanvasAction): Promise<LibraryCanvasResult> {
  if (typeof window === "undefined") return Promise.resolve({ status: "unavailable", error: "当前没有客户端画布" });
  if (!LIBRARY_CANVAS_ACTIONS.includes(action.action) || !action.projectId || !Number.isSafeInteger(action.ownerId) || !action.operationId) {
    return Promise.resolve({ status: "failed", error: "画布动作身份或参数无效" });
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ status: "unknown", error: "画布尚未确认完成；保持原操作ID查询，勿重复执行" }), 120_000);
    const detail: Detail = { ...action, resolve: (result) => { window.clearTimeout(timer); resolve(result); } };
    const event = new CustomEvent(EVENT, { detail, cancelable: true });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) { window.clearTimeout(timer); resolve({ status: "unavailable", error: "目标项目的画布未挂载，或当前账号不匹配" }); }
  });
}

export function subscribeLibraryCanvasActions(
  canHandle: (action: LibraryCanvasAction) => boolean,
  execute: (action: LibraryCanvasAction) => Promise<LibraryCanvasResult>,
): () => void {
  const listener = (event: Event) => {
    const request = event as CustomEvent<Detail>;
    if (request.defaultPrevented || !request.detail || !LIBRARY_CANVAS_ACTIONS.includes(request.detail.action) || typeof request.detail.resolve !== "function" || !canHandle(request.detail)) return;
    request.preventDefault();
    void execute(request.detail).then(request.detail.resolve).catch(() => request.detail.resolve({ status: "unknown", error: "画布操作未确认；请读回核对" }));
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
