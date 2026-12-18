// POST /api/agent/sessions/[id]/fork {up_to_message_id?} —— 从某一轮分叉出全新会话。
// 纯代理到闸道 POST /agent/v1/sessions/:id/fork：闸道复制 1..N 轮（含工具产出）成独立会话，
// 原会话完整保留；回 {session_id}。
import { NextRequest, NextResponse } from "next/server";
import { callAgentGateway, type AgentGatewayResponse } from "@/lib/agent/agent-gateway";
import { agentCallerFailureCode, resolveAgentCaller, SESSION_ID_PATTERN } from "@/lib/agent/agent-session-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "sfo1";

function fail(status: number, message: string, code: string): NextResponse {
  return NextResponse.json({ success: false, error: message, code }, { status });
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return fail(caller.status, caller.message, agentCallerFailureCode(caller));
  const { id } = await context.params;
  if (!SESSION_ID_PATTERN.test(id)) return fail(400, "会话 id 无效。", "invalid_session_id");
  let body: { up_to_message_id?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  const upTo = typeof body.up_to_message_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(body.up_to_message_id)
    ? body.up_to_message_id
    : undefined;
  let resp: AgentGatewayResponse;
  try {
    resp = await callAgentGateway(`/agent/v1/sessions/${id}/fork`, {
      method: "POST",
      key: caller.key,
      body: upTo ? { up_to_message_id: upTo } : {},
    });
  } catch {
    return fail(502, "Agent 网关连接失败，请稍后重试。", "agent_gateway_unreachable");
  }
  if (resp.status >= 200 && resp.status < 300) {
    return NextResponse.json(resp.json ?? {}, { status: resp.status, headers: { "Cache-Control": "no-store" } });
  }
  return resp.json !== null
    ? NextResponse.json(resp.json, { status: resp.status })
    : new NextResponse(resp.text || "", { status: resp.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
