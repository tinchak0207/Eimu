// 会话元数据（重命名 / 置顶）：账号级、服务端存储（PRD §3.3、§六-1 账号归属）。
// 网关只存会话本体，没有用户可改的标题与置顶位——这两个附加栏位存站点 Blob，
// 前端把它叠在网关会话目录上。读写都以已验证的 userId 为键，跨设备同步。
import { get, put } from "@/lib/media/blob-backend";

export interface SessionMetaEntry {
  title?: string;
  pinned?: boolean;
  updatedAt: number;
}
export type SessionMetaMap = Record<string, SessionMetaEntry>;

const MAX_ENTRIES = 2000;
const MAX_TITLE = 60;
const memory = new Map<number, SessionMetaMap>();

function key(userId: number): string {
  return `agent-session-meta/${userId}.json`;
}

async function readText(result: unknown): Promise<string | null> {
  if (!result) return null;
  const r = result as { blob?: Blob; stream?: ReadableStream<Uint8Array> | null };
  if (r.blob) return r.blob.text();
  if (r.stream) return new Response(r.stream).text();
  return null;
}

export async function loadSessionMeta(userId: number): Promise<SessionMetaMap> {
  const cached = memory.get(userId);
  if (cached) return cached;
  try {
    const result = await get(key(userId), { access: "private" }).catch(() => null);
    const text = await readText(result);
    if (text) {
      const parsed = JSON.parse(text) as SessionMetaMap;
      if (parsed && typeof parsed === "object") {
        memory.set(userId, parsed);
        return parsed;
      }
    }
  } catch {
    /* 读失败按空处理 */
  }
  return {};
}

export function applyMetaPatch(
  map: SessionMetaMap,
  sessionId: string,
  patch: { title?: unknown; pinned?: unknown },
  now: number = Date.now(),
): SessionMetaMap {
  const prev = map[sessionId] ?? { updatedAt: now };
  const next: SessionMetaEntry = { ...prev, updatedAt: now };
  if (typeof patch.title === "string") {
    const t = patch.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    if (t) next.title = t;
    else delete next.title;
  }
  if (typeof patch.pinned === "boolean") {
    if (patch.pinned) next.pinned = true;
    else delete next.pinned;
  }
  const out: SessionMetaMap = { ...map };
  if (next.title === undefined && next.pinned === undefined) delete out[sessionId];
  else out[sessionId] = next;
  const ids = Object.keys(out);
  if (ids.length > MAX_ENTRIES) {
    ids
      .sort((a, b) => out[a].updatedAt - out[b].updatedAt)
      .slice(0, ids.length - MAX_ENTRIES)
      .forEach((id) => delete out[id]);
  }
  return out;
}

export async function patchSessionMeta(
  userId: number,
  sessionId: string,
  patch: { title?: unknown; pinned?: unknown },
): Promise<SessionMetaMap> {
  const next = applyMetaPatch(await loadSessionMeta(userId), sessionId, patch);
  memory.set(userId, next);
  try {
    await put(key(userId), JSON.stringify(next), { access: "private", addRandomSuffix: false, allowOverwrite: true });
  } catch {
    /* Blob 不可用时仅进程内记忆（本地调试） */
  }
  return next;
}
