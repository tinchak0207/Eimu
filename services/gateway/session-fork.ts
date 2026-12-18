// 资料库「从此处分叉」（PRD §3.3 / §4.4）：把一场对话复制到某一轮之前，得到一场新的独立会话。
// 原会话完整保留；新会话继承 L0 记忆与画布/工作流快照，之后各走各的。
//
// boundary 语义（opencode Session.fork）：messageID 是**排他**边界——只复制 id < messageID
// 的消息；缺省＝整场复制。前端传「被选轮的下一轮 user 消息 id」，选最后一轮则不传。
import type { SessionState } from "./types-gateway.ts"
import { jsonError } from "./gw-lib.ts"
import { getOwnedSession, sessions, deleteOpencodeSession } from "./sessions-core.ts"
import { opencodeFetch } from "./opencode-client.ts"
import { hashKey } from "./auth-gw.ts"
import { saveSession } from "./persistence.ts"

const OC_MESSAGE_ID = /^msg_[A-Za-z0-9]{8,64}$/

export async function handleForkSession(key: string, id: string, req: Request): Promise<Response> {
  const source = getOwnedSession(key, id)
  if (!source) return jsonError(404, "session not found", "not_found", "not_found")

  let upTo: string | undefined
  try {
    const raw = (await req.json()) as { up_to_message_id?: unknown } | null
    if (raw && typeof raw.up_to_message_id === "string" && raw.up_to_message_id.trim()) {
      upTo = raw.up_to_message_id.trim()
    }
  } catch {
    upTo = undefined
  }
  if (upTo !== undefined && !OC_MESSAGE_ID.test(upTo)) {
    return jsonError(400, "up_to_message_id 不是合法的消息 id", "invalid_request", "invalid_request")
  }

  let res: Response
  try {
    res = await opencodeFetch(`/session/${source.opencodeSessionId}/fork`, {
      method: "POST",
      body: JSON.stringify(upTo ? { messageID: upTo } : {}),
      timeoutMs: 30000,
    })
  } catch {
    return jsonError(502, "opencode backend unreachable", "backend_unreachable", "backend_error")
  }
  if (!res.ok) return jsonError(502, `opencode fork failed: ${res.status}`, "backend_error", "backend_error")
  let body: { id?: string }
  try {
    body = (await res.json()) as { id?: string }
  } catch {
    return jsonError(502, "opencode returned an invalid fork response", "backend_error", "backend_error")
  }
  if (!body.id || !/^ses_/.test(body.id)) {
    return jsonError(502, "opencode did not return a session id", "backend_error", "backend_error")
  }

  const sessionId = crypto.randomUUID()
  const state: SessionState = {
    sessionId,
    apiKey: key,
    opencodeSessionId: body.id,
    clients: new Set(),
    pendingConfirms: new Map(),
    pendingQuestions: new Map(),
    resolvedConfirms: new Map(),
    eventCounter: 0,
    replayBuffer: [],
    lastActivityAt: Date.now(),
    partTextEmitted: new Map(),
    partStripState: new Map(),
    announcedUrls: new Set(),
    toolStatusSeen: new Set(),
    toolInvokeSeen: new Set(),
    stepCostLogged: new Set(),
    messageRole: new Map(),
    suppressedParts: new Set(),
    canvasUnitByCall: new Map(),
    canvasUnitByTask: new Map(),
    sessionTasks: new Map(),
    // 继承：画布/工作流快照（分叉点之后的画布以新会话各自演进）、L0 记忆、注入标记
    // （被复制的历史里已含当时的 system 注入，不重复注入）。
    canvasSnapshot: source.canvasSnapshot,
    workflowSnapshot: source.workflowSnapshot,
    vettingInjected: source.vettingInjected,
    userMemory: source.userMemory,
    profileOnboardingPending: false,
    memoryTemporary: source.memoryTemporary,
    lastPromptBody: null,
    turnGen: 0,
    turnTextChars: 0,
    turnReasoningChars: 0,
    turnRetries: 0,
    turnAborted: false,
    retryQueued: false,
  }
  sessions.set(sessionId, state)
  if (!saveSession(state)) {
    sessions.delete(sessionId)
    void deleteOpencodeSession(body.id)
    return jsonError(503, "session persistence unavailable — refusing to create a session that would be lost on restart", "persistence_unavailable", "server_error")
  }
  const user_id = await hashKey(key)
  console.log(`[gateway] session forked: ${id} -> ${sessionId} (opencode ${source.opencodeSessionId} -> ${body.id}, upTo=${upTo ?? "all"})`)
  return Response.json({ session_id: sessionId, user_id, forked_from: id })
}
