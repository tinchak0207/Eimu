/**
 * 时间轴代理的浏览器端客户端（/api/agent/sessions/[id]/timeline/*）。
 * 写入一律带 timeline_id + base_version；409 带回最新版本，调用方重新读取再改。
 */
import type { TimelineDoc, TimelineOp, AspectName } from "./core";
import { authHeaders } from "@/lib/agent/agent-chat-client/auth";

export interface TimelineSummary {
  id: string;
  project_id: string;
  title: string;
  version: number;
  duration: number;
  item_count: number;
  aspect: AspectName;
  updated_at: string;
}

export type TimelineDocView = TimelineDoc & { total_duration_sec?: number };

export class TimelineHttpError extends Error {
  status: number;
  code: string;
  latestVersion?: number;
  constructor(status: number, code: string, message: string, latestVersion?: number) {
    super(message);
    this.name = "TimelineHttpError";
    this.status = status;
    this.code = code;
    this.latestVersion = latestVersion;
  }
  get isConflict(): boolean {
    return this.status === 409;
  }
}

function base(sessionId: string): string {
  return `/api/agent/sessions/${encodeURIComponent(sessionId)}/timeline`;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  // 站内代理的 resolveAgentCaller 要 token + x-user-id 成对：缺了每个请求都会 401（与附件票据同一套头）。
  let auth: Record<string, string>;
  try {
    auth = authHeaders("请先登录后再使用时间轴。");
  } catch (e) {
    throw new TimelineHttpError(401, "not_authenticated", e instanceof Error ? e.message : "请先登录后再使用时间轴。");
  }
  const res = await fetch(url, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", ...auth, ...(init?.headers ?? {}) } });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* 非 JSON 响应按文本报错 */
  }
  if (!res.ok) {
    const err = (json.error ?? {}) as { code?: string; message?: string };
    const msg = typeof json.error === "string" ? json.error : err.message || text.slice(0, 120) || `HTTP ${res.status}`;
    throw new TimelineHttpError(res.status, err.code || (typeof json.code === "string" ? json.code : "http_error"), msg, typeof json.latest_version === "number" ? json.latest_version : undefined);
  }
  return json as T;
}

export const timelineApi = {
  /** 浏览器工作面只看「本会话建的」时间线（scope=session）；projectId 仅为兼容保留，不再放宽范围。 */
  list: (sid: string, _projectId?: string) => call<{ timelines: TimelineSummary[] }>(`${base(sid)}?scope=session`),
  get: (sid: string, id: string) => call<TimelineDocView>(`${base(sid)}/get?timeline_id=${encodeURIComponent(id)}`),
  create: (sid: string, body: { project_id?: string; title?: string; aspect?: AspectName }) =>
    call<TimelineDocView>(`${base(sid)}/create`, { method: "POST", body: JSON.stringify(body) }),
  ops: (sid: string, id: string, baseVersion: number, ops: TimelineOp[], reason?: string) =>
    call<{ version: number; doc: TimelineDocView }>(`${base(sid)}/ops?timeline_id=${encodeURIComponent(id)}`, {
      method: "POST",
      body: JSON.stringify({ base_version: baseVersion, ops, reason }),
    }),
  restore: (sid: string, id: string, version: number, baseVersion: number) =>
    call<{ version: number; doc: TimelineDocView }>(`${base(sid)}/restore?timeline_id=${encodeURIComponent(id)}`, {
      method: "POST",
      body: JSON.stringify({ version, base_version: baseVersion }),
    }),
  remove: (sid: string, id: string) =>
    call<{ ok: boolean }>(`${base(sid)}/delete?timeline_id=${encodeURIComponent(id)}`, { method: "POST", body: "{}" }),
  mediaTicket: (sid: string) =>
    call<{ ticket: string; expires_in_ms: number }>(`${base(sid)}/media-ticket`, { method: "POST", body: "{}" }),
};
