import { NextRequest, NextResponse } from "next/server";
import { callAgentGateway } from "@/lib/agent/agent-gateway";
import { resolveAgentCaller, SESSION_ID_PATTERN } from "@/lib/agent/agent-session-guard";
export const runtime = "nodejs";
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return NextResponse.json({ ok: false, error: caller.message }, { status: caller.status });
  const { id } = await context.params;
  if (!SESSION_ID_PATTERN.test(id)) return NextResponse.json({ ok: false }, { status: 400 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.id !== "string" || (typeof body.ok !== "boolean" && !["status", "claim"].includes(body.command)) || JSON.stringify(body).length > 16_384) return NextResponse.json({ ok: false }, { status: 400 });
  const response = await callAgentGateway(`/agent/v1/sessions/${id}/library/action-result`, { key: caller.key, method: "POST", body });
  return NextResponse.json(response.json ?? { ok: false }, { status: response.status });
}
