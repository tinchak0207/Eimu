export const LIBRARY_ACTION_EVENT = "eimu:library-action";
export const LIBRARY_READY_EVENT = "eimu:library-ready";
export const LIBRARY_CANCEL_EVENT = "eimu:library-cancel";
export function dispatchLibraryCancellation(sessionId: string, id: string) { window.dispatchEvent(new CustomEvent(LIBRARY_CANCEL_EVENT, { detail: { sessionId, id } })); }
export const LIBRARY_ACTIONS = ["open_history", "open_assets", "open_conversations", "open_project", "open_conversation", "export_history", "download_history", "rerun_history", "canvas_asset_approve", "canvas_asset_reject", "canvas_asset_replace", "canvas_asset_regenerate", "canvas_shot_approve", "canvas_shot_reject", "canvas_assets_export", "canvas_shots_export", "canvas_mount_sync"] as const;
export type LibraryActionName = typeof LIBRARY_ACTIONS[number];
export interface LibraryClientAction { id: string; action: LibraryActionName; params: Record<string, unknown>; sessionId: string; eventId?: number; attempt?: number }
let readyAction: (LibraryClientAction & { owner: number }) | null = null;
export function registerLibraryReadyAction(action: LibraryClientAction & { owner: number }) { readyAction = action; }
export function captureLibraryReadiness(action: string, params: Record<string, unknown> = {}) {
  if (!readyAction || readyAction.action !== action) return {};
  const key = action === "open_project" ? "projectId" : action === "open_conversation" ? "sessionId" : null;
  if (key && readyAction.params[key] !== params[key]) return {};
  return { operationId: readyAction.id, sourceSessionId: readyAction.sessionId, ownerId: readyAction.owner, attempt: readyAction.attempt ?? 0 };
}
export function announceLibraryReady(action: string, params: Record<string, unknown> = {}) {
  window.dispatchEvent(new CustomEvent(LIBRARY_READY_EVENT, { detail: { action, params } }));
}
export function dispatchLibraryClientAction(sessionId: string, raw: unknown, eventId?: number) {
  if (!raw || typeof raw !== "object") return;
  const value = raw as LibraryClientAction;
  if (!LIBRARY_ACTIONS.includes(value.action) || typeof value.id !== "string" || !value.params || typeof value.params !== "object") return;
  window.dispatchEvent(new CustomEvent(LIBRARY_ACTION_EVENT, { detail: { ...value, sessionId, eventId } }));
}
