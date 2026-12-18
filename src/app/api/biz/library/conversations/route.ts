import { NextRequest, NextResponse } from "next/server";
import { withVerifiedLibraryRequest } from "@/lib/library/verified-request";
import { GET as listSessions, POST as createSession } from "@/app/api/agent/sessions/route";
import { GET as getSession, DELETE as deleteSession } from "@/app/api/agent/sessions/[id]/route";
import { GET as getTranscript } from "@/app/api/agent/sessions/[id]/transcript/route";
import { POST as forkSession } from "@/app/api/agent/sessions/[id]/fork/route";
import { SESSION_ID_PATTERN } from "@/lib/agent/agent-session-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return withVerifiedLibraryRequest(req, async (invoke) => {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return NextResponse.json({ success: false, error: "请求体必须是合法 JSON", code: "invalid_payload" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ success: false, error: "请求体必须是对象", code: "invalid_payload" }, { status: 400 });
    if (body.action === "list") return invoke(listSessions, "/api/agent/sessions");
    if (body.action === "create") {
      const payload = { ...(typeof body.temporary === "boolean" ? { temporary: body.temporary } : {}) };
      return invoke(createSession, "/api/agent/sessions", { method: "POST", body: payload });
    }
    const id = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    if (!SESSION_ID_PATTERN.test(id)) return NextResponse.json({ success: false, error: "会话 id 无效", code: "invalid_session_id" }, { status: 400 });
    const params = { params: Promise.resolve({ id }) };
    if (body.action === "fork") {
      const upTo = body.upToMessageId;
      if (upTo !== undefined && (typeof upTo !== "string" || !/^msg_[A-Za-z0-9]{8,64}$/.test(upTo))) return NextResponse.json({ success: false, error: "upToMessageId 必须为有效消息 id", code: "invalid_payload" }, { status: 400 });
      return invoke((request) => forkSession(request, params), `/api/agent/sessions/${id}/fork`, { method: "POST", body: upTo === undefined ? {} : { up_to_message_id: upTo } });
    }
    if (body.action === "get") return invoke((request) => getSession(request, params), `/api/agent/sessions/${id}`);
    if (body.action === "delete") return invoke((request) => deleteSession(request, params), `/api/agent/sessions/${id}`, { method: "DELETE" });
    if (body.action === "transcript") {
      const limit = body.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 1000)) return NextResponse.json({ success: false, error: "limit 必须为 1-1000 的整数", code: "invalid_payload" }, { status: 400 });
      return invoke((request) => getTranscript(request, params), `/api/agent/sessions/${id}/transcript${limit === undefined ? "" : `?limit=${limit}`}`);
    }
    return NextResponse.json({ success: false, error: "不支持的对话管理 action", code: "invalid_payload" }, { status: 400 });
  });
}
