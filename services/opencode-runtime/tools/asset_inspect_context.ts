import { tool } from "@opencode-ai/plugin/tool"
import { ok, fail, harnessInternalHeaders } from "../lib/client"

const GATEWAY = process.env.GATEWAY_URL || "http://127.0.0.1:8081"

/**
 * 反查用户从资料库带入的「超级附件」来历（2026-11-25）。
 * 用户消息尾部的 [ASSET_REFS_BLOCK] 里每条引用已内嵌 context（原提示词/模型/尺寸/来历）——
 * 那部分直接读，不必调本工具。本工具只补一件事：kind=session 的引用（用户带入的另一场旧对话）
 * 需要读逐字稿。通道＝memory_note 同形（loopback），归属由网关按会话身份判定，只能读本人对话。
 */
export default tool({
  description:
    "读取用户从资料库带入的旧对话（ASSET_REFS_BLOCK 里 kind=session 的引用）的逐字稿，用来沿用当时的设定/参数。图片/视频/角色/作品引用的来历已内嵌在块里，直接读不要调本工具。contextMode=media_only 的引用不要调。",
  args: {
    source_session_id: tool.schema.string().describe("引用里的 sourceSessionId（必填）"),
    max_chars: tool.schema.number().optional().describe("逐字稿上限字数，默认 6000，最多 12000"),
  },
  async execute(args, context) {
    const target = typeof args.source_session_id === "string" ? args.source_session_id.trim() : ""
    if (!target) return fail("missing_required_args", "asset_inspect_context 缺少 source_session_id。")
    const sessionID = typeof context.sessionID === "string" ? context.sessionID.trim() : ""
    if (!sessionID) return fail("missing_session", "asset_inspect_context 需要会话上下文（sessionID），当前调用没有。")
    try {
      const res = await fetch(`${GATEWAY}/internal/memory/session-inspect`, {
        method: "POST",
        headers: harnessInternalHeaders(),
        body: JSON.stringify({
          session_id: sessionID,
          target_session_id: target,
          ...(typeof args.max_chars === "number" ? { max_chars: args.max_chars } : {}),
        }),
        signal: AbortSignal.timeout(25000),
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, any>
      if (!res.ok || data.ok !== true) {
        const code = typeof data?.error?.code === "string" ? data.error.code : "session_inspect_failed"
        const message = typeof data?.error?.message === "string" ? data.error.message : `HTTP ${res.status}`
        return fail(code, message, { http_status: res.status })
      }
      return ok({ title: `已读取旧对话（${data.turns} 条消息）`, session_id: data.session_id, turns: data.turns, transcript: data.transcript, note: data.note })
    } catch (e) {
      return fail("gateway_unreachable", (e as Error).message)
    }
  },
})
