// 资料库前端数据层：会话元数据、分叉、角色卡、合集（资产包）。
// 历史记录走现成的 history-client-store；作品走 canvas/review-client。
import { agentFetch } from "@/lib/agent/agent-chat-client/auth";
import { authHeaders } from "@/lib/canvas/client";
import type { AssetPack, AssetPackItem } from "@/lib/media/asset-pack-store";
import type { CharacterCard } from "@/lib/media/character-cards";
import type { SessionMetaMap } from "./session-meta-store";

export type { AssetPack, AssetPackItem, CharacterCard, SessionMetaMap };

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const auth = authHeaders();
  if (!auth) throw new Error("请先登录");
  const headers: Record<string, string> = { ...auth };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok || !json) throw new Error(json?.error || json?.message || `请求失败（${res.status}）`);
  return json;
}

export async function fetchSessionMeta(): Promise<SessionMetaMap> {
  const data = (await agentFetch("/api/agent/session-meta", { method: "GET" })) as { meta?: SessionMetaMap };
  return data?.meta ?? {};
}

export async function patchSessionMetaRemote(
  sessionId: string,
  patch: { title?: string; pinned?: boolean },
): Promise<SessionMetaMap> {
  const data = (await agentFetch("/api/agent/session-meta", {
    method: "PATCH",
    body: JSON.stringify({ sessionId, ...patch }),
  })) as { meta?: SessionMetaMap };
  return data?.meta ?? {};
}

/** 从某一轮分叉：返回新会话 id。原会话完整保留。 */
export async function forkAgentSession(sessionId: string, upToMessageId?: string): Promise<string> {
  const data = (await agentFetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}/fork`, {
    method: "POST",
    body: JSON.stringify(upToMessageId ? { up_to_message_id: upToMessageId } : {}),
  })) as { session_id?: string };
  if (!data?.session_id) throw new Error("分叉失败，没有创建新对话");
  return data.session_id;
}

export const fetchCharacterCards = async (): Promise<CharacterCard[]> =>
  (await call<{ cards?: CharacterCard[] }>("/api/character-cards")).cards ?? [];

export const fetchCollections = async (): Promise<AssetPack[]> =>
  (await call<{ packs?: AssetPack[] }>("/api/assets")).packs ?? [];

export const saveCollection = async (pack: AssetPack): Promise<AssetPack> =>
  (await call<{ pack: AssetPack }>("/api/assets", { method: "PUT", body: pack })).pack;

export const deleteCollection = async (id: string): Promise<void> => {
  await call("/api/assets", { method: "DELETE", body: { ids: [id] } });
};
