// 运营后台内部调用。放在 tools/ 之外（本档不是 tool）。
import { harnessInternalHeaders } from "./client"

const GATEWAY = process.env.GATEWAY_URL || "http://127.0.0.1:8081"

export type GrowthReply = { ok: true; result: unknown } | { ok: false; code: string; error: string }

export async function growthDesk(sessionID: string, op: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<GrowthReply> {
  const timeout = AbortSignal.timeout(60_000)
  try {
    const res = await fetch(`${GATEWAY}/internal/growth`, {
      method: "POST",
      headers: harnessInternalHeaders(),
      body: JSON.stringify({ session_id: sessionID, op, params }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const body = (await res.json().catch(() => null)) as GrowthReply | null
    return body ?? { ok: false, code: "invalid_response", error: "运营后台没有返回有效回执，先 queue_list 核对再决定是否重试" }
  } catch {
    return { ok: false, code: "gateway_unreachable", error: "运营后台暂时连不上，稍后重试" }
  }
}
