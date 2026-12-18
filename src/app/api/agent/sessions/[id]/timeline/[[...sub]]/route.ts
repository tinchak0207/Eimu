// GET/POST /api/agent/sessions/[id]/timeline/<sub> —— 时间轴工作面代理（PRD §7.4，照 director 代理惯例）。
//
// 验人（resolveAgentCaller）→ 换服务端 B 端 key → 转发网关 /agent/v1/timelines/<sub>?session_id=<id>。
// 网关侧身份闸（timeline_id + base_version、跨 key 隔离）才是权威；这里只做白名单与体积上限。
// GET：（空）=列表 / get / history / diff；POST：create / ops / write / restore / delete / ui-context（浏览器上行摘要）。非白名单一律 404。

import { NextRequest, NextResponse } from "next/server";
import { callAgentGateway, type AgentGatewayResponse } from "@/lib/agent/agent-gateway";
import { agentCallerFailureCode, resolveAgentCaller, SESSION_ID_PATTERN } from "@/lib/agent/agent-session-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "sfo1";

/** 整段写回含全部片段与关键帧，给 2MB（与网关 MAX_DOC_BYTES 同值）。 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const GET_SUBPATHS = new Set(["", "get", "history", "diff"]);
const POST_SUBPATHS = new Set(["create", "ops", "write", "restore", "delete", "ui-context", "media-ticket"]);
/** 网关路由只认这几个 query 键；其余丢弃（含调用方伪造的 session_id）。 */
const FORWARD_QUERY = ["timeline_id", "project_id", "version", "a", "b", "scope"] as const; // agent=1 只给 opencode 工具直连网关用，代理不转发

function fail(status: number, message: string, code: string): NextResponse {
  return NextResponse.json({ success: false, error: message, code }, { status });
}

function gatewayResponse(resp: AgentGatewayResponse): NextResponse {
  if (resp.status >= 200 && resp.status < 300) {
    return NextResponse.json(resp.json ?? {}, { status: resp.status, headers: { "Cache-Control": "no-store" } });
  }
  return resp.json !== null
    ? NextResponse.json(resp.json, { status: resp.status })
    : new NextResponse(resp.text || "", { status: resp.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

function subPath(req: NextRequest): string {
  const path = req.nextUrl.pathname.replace(/\/+$/, "");
  const tail = path.split("/").pop() ?? "";
  return tail === "timeline" ? "" : tail;
}

function gatewayUrl(req: NextRequest, id: string, sub: string): string {
  const q = new URLSearchParams({ session_id: id });
  for (const k of FORWARD_QUERY) {
    const v = req.nextUrl.searchParams.get(k);
    if (v) q.set(k, v);
  }
  return `/agent/v1/timelines${sub ? `/${sub}` : ""}?${q.toString()}`;
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return fail(caller.status, caller.message, agentCallerFailureCode(caller));
  const { id } = await context.params;
  if (!SESSION_ID_PATTERN.test(id)) return fail(400, "会话 id 无效。", "invalid_session_id");
  const sub = subPath(req);
  if (!GET_SUBPATHS.has(sub)) return fail(404, "不支持的时间轴查询。", "unsupported_subpath");
  let resp: AgentGatewayResponse;
  try {
    resp = await callAgentGateway(gatewayUrl(req, id, sub), { method: "GET", key: caller.key });
  } catch {
    return fail(502, "Agent 网关连接失败，请稍后重试。", "agent_gateway_unreachable");
  }
  return gatewayResponse(resp);
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const caller = await resolveAgentCaller(req);
  if (!caller.ok) return fail(caller.status, caller.message, agentCallerFailureCode(caller));
  const { id } = await context.params;
  if (!SESSION_ID_PATTERN.test(id)) return fail(400, "会话 id 无效。", "invalid_session_id");
  const sub = subPath(req);
  if (!POST_SUBPATHS.has(sub)) return fail(404, "不支持的时间轴操作。", "unsupported_subpath");

  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return fail(400, "请求体读取失败。", "invalid_request");
  }
  if (raw.length > MAX_BODY_BYTES) return fail(413, "请求体过大。", "request_too_large");
  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "请求体格式无效。", "invalid_request");
    }
  }
  // 前端发起的写入一律标 human：actor 不信任调用方自报（agent 写入只走 opencode 工具直连网关）。
  if (body && typeof body === "object" && !Array.isArray(body)) (body as Record<string, unknown>).actor = "human";

  let resp: AgentGatewayResponse;
  try {
    resp = await callAgentGateway(gatewayUrl(req, id, sub), { method: "POST", key: caller.key, body });
  } catch {
    return fail(502, "Agent 网关连接失败，请稍后重试。", "agent_gateway_unreachable");
  }
  return gatewayResponse(resp);
}
