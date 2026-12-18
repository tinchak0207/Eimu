// 时间轴 v2 工具共用层：鉴权（resolveKey → Bearer）+ 网关 /agent/v1/timelines 调用 + 错误对照。
// 不是 tool，必须放在 tools/ 之外。
import { ok, fail, resolveKey } from "./client"

const GATEWAY = process.env.GATEWAY_URL || "http://127.0.0.1:8081"

type Ctx = { sessionID: string; abort: AbortSignal }

function errOf(data: Record<string, unknown>, status: number): string {
  const e = data?.error
  if (typeof e === "string" && e) return e
  if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") return (e as { message: string }).message
  return `HTTP ${status}`
}

/**
 * 调网关并把结果译成 agent 能直接行动的形态：
 * 409 → timeline_conflict（附最新版本号与这段期间的 diff，提示先 timeline_v2_get 再改）；
 * 400 op 非法 → timeline_invalid_op（附 op_index 与 op 级错误码，整批未执行）。
 */
export async function tlCall(
  context: Ctx,
  path: string,
  method: "GET" | "POST",
  opts: { query?: Record<string, string | number | undefined>; body?: unknown; title: string; pick?: (d: Record<string, unknown>) => Record<string, unknown> },
) {
  let key: string
  try {
    key = await resolveKey(context.sessionID, context.abort)
  } catch (e) {
    return fail("auth_error", (e as Error).message || "无法解析 API key")
  }
  const q = new URLSearchParams({ session_id: context.sessionID })
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) q.set(k, String(v))
  try {
    const res = await fetch(`${GATEWAY}/agent/v1/timelines${path}?${q.toString()}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      ...(method === "POST" ? { body: JSON.stringify(opts.body ?? {}) } : {}),
      signal: context.abort,
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.ok) return ok({ title: opts.title, ...(opts.pick ? opts.pick(data) : data) })
    const msg = errOf(data, res.status)
    if (res.status === 409) {
      return fail("timeline_conflict", `${msg}。先 timeline_v2_get 重新读取最新版本，基于它重新写 ops；不要沿用旧 base_version 重试。`, {
        latest_version: data.latest_version,
        changes_since_base: data.diff,
      })
    }
    if (res.status === 400 && data.op_code) {
      return fail("timeline_invalid_op", `${msg}（第 ${(data.op_index as number | null) ?? "?"} 条 op，错误码 ${String(data.op_code)}）。整批未执行，修正该条后整批重发。`, { op_index: data.op_index, op_code: data.op_code })
    }
    if (res.status === 404) return fail("timeline_not_found", `${msg}。先 timeline_v2_list 确认 timeline_id，不要自己编。`)
    return fail(`http_${res.status}`, msg)
  } catch (e) {
    return fail("network_error", (e as Error).message || "gateway 不可达")
  }
}
