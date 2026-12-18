/** 素材直读地址：票按时间线所有者签发（网关 /agent/v1/timeline-media），浏览器 <video>/<img> 直连，不经站内代理。 */
import { AGENT_UPLOADS_ORIGIN } from "@/lib/agent/agent-uploads";
import { timelineApi } from "../client";

const SAFETY_MS = 120_000;
const cache = new Map<string, { ticket: string; expiresAt: number }>();
const inflight = new Map<string, Promise<string>>();

export async function mediaTicket(sessionId: string): Promise<string> {
  const hit = cache.get(sessionId);
  if (hit && hit.expiresAt - SAFETY_MS > Date.now()) return hit.ticket;
  const pending = inflight.get(sessionId);
  if (pending) return pending;
  const p = timelineApi
    .mediaTicket(sessionId)
    .then((r) => {
      cache.set(sessionId, { ticket: r.ticket, expiresAt: Date.now() + (r.expires_in_ms || 3_600_000) });
      return r.ticket;
    })
    .finally(() => inflight.delete(sessionId));
  inflight.set(sessionId, p);
  return p;
}

export async function timelineMediaUrl(sessionId: string, timelineId: string, assetId: string): Promise<string | null> {
  try {
    const t = await mediaTicket(sessionId);
    return `${AGENT_UPLOADS_ORIGIN}/agent/v1/timeline-media/${encodeURIComponent(timelineId)}/${encodeURIComponent(assetId)}?t=${encodeURIComponent(t)}`;
  } catch {
    return null;
  }
}
