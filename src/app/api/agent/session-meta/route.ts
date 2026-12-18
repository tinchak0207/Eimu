// GET /api/agent/session-meta —— 本账号全部会话的重命名/置顶元数据。
// PATCH /api/agent/session-meta {sessionId, title?, pinned?} —— 改一条。
import { NextRequest, NextResponse } from "next/server";
import { agentCallerFailureCode, resolveAgentCaller, SESSION_ID_PATTERN } from "@/lib/agent/agent-session-guard";
import { loadSessionMeta, patchSessionMeta } from "@/lib/library/session-meta-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(status: number, message: string, code: string): NextResponse {
  return NextResponse.json({ success: false, error: message, code }, { status });
}

export async function GET(req: NextRequest) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return fail(caller.status, caller.message, agentCallerFailureCode(caller));
  const meta = await loadSessionMeta(caller.userId);
  return NextResponse.json({ success: true, meta }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: NextRequest) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return fail(caller.status, caller.message, agentCallerFailureCode(caller));
  let body: { sessionId?: unknown; title?: unknown; pinned?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(400, "请求体不是合法 JSON。", "bad_request");
  }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!SESSION_ID_PATTERN.test(sessionId)) return fail(400, "会话 id 无效。", "invalid_session_id");
  const meta = await patchSessionMeta(caller.userId, sessionId, { title: body.title, pinned: body.pinned });
  return NextResponse.json({ success: true, meta }, { headers: { "Cache-Control": "no-store" } });
}
