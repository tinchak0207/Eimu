/**
 * 时间轴「上行摘要」（PRD 6.6）：人在看哪、选了什么，防抖后推给网关；
 * agent 读 timeline_v2_get 时一并拿到，并按「选中片段 → 框选区间 → 播放头片段」解析「这段」。
 * 人做过的修改不在这里维护：网关版本日志里 actor=human 的条目就是真源。
 */
export interface TimelineUiContext {
  surface: "canvas" | "timeline";
  timeline_id: string | null;
  version: number | null;
  playhead: number;
  selected_item_ids: string[];
  range: { start: number; end: number } | null;
}

import { tryAuthHeaders } from "@/lib/agent/agent-chat-client/auth";

export function pushTimelineUiContext(sessionId: string, ctx: TimelineUiContext): void {
  const auth = tryAuthHeaders();
  if (!auth) return; // 未登录：静默跳过
  void fetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}/timeline/ui-context`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify(ctx),
    keepalive: true,
  }).catch(() => {
    /* 视线摘要是尽力而为：失败不打扰用户，下一次变化会重推 */
  });
}
