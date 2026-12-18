// 从 index.ts 无损抽取（2026-09-19 第一阶段）：Sessions HTTP 业务区段。
// 迁出区间：原 index.ts 4928–4972（L0 画像 onboarding＋S7 用户级 Settings）、
// 6320–6365（handleGetSession）、6371–6503（P1-E1 历史读取辅助＋handleGetSessionMessages）。
// 依赖说明：
//  - jsonError：import 自 ./gw-lib.ts
//  - loadUserSettings：import 自 ./persistence（照抄 index.ts 头部 import 符号）
//  - gzipSync：import 自 node:zlib（照抄 index.ts 头部 import 语句）
//  - SessionState：TODO types-gateway.ts 未建（B 路任务），整合时改
//    `import type { SessionState } from "./types-gateway.ts"`；本档先以结构占位型别（只用 apiKey）
//  - getOwnedSession / opencodeHeaders / OPENCODE_URL / TAIL_PAYLOAD_MARKER：仍定义在
//    index.ts（≈1352/1119/462/5394 行），以 declare 占位（bun build 只转译不查名），
//    整合阶段接线时替换为正式 import
import { gzipSync } from "node:zlib"
import { loadUserSettings } from "./persistence"
import { jsonError } from "./gw-lib.ts"
import type { SessionState } from "./types-gateway.ts"
import { MergedReplayFrame } from "./replay-frame.ts"
import { isSystemWakeText, isHiddenSubagentBusText, isInternalMechanismText, clientVisibleWakeText, stripSystemReminders, isCompactionSummaryInfo, COMPACTION_PART_TYPE } from "./system-wake.ts"
import { getOwnedSession, resolveSessionRuntimeStatus } from "./sessions-core.ts"
import { liveChildCount } from "./session-activity.ts"
import { TAIL_DATA_MARKER, TAIL_PAYLOAD_MARKER, GW_TOKEN_RE } from "./messages-gw.ts"
import { opencodeFetch } from "./opencode-client.ts"
import { t2sVisibleText, stripOutboundFeed, stripOutboundFlush, type PartStripState } from "./outbound-sanitize.ts"
import { scrubVisibleFrame, OPT_HARNESS_PATH_RE } from "./delivery-gate-scrub.ts"
import { isModelSelfFixError, visibleToolError } from "./user-facing-error.ts"
import { parseToolOutput } from "./events-translate-core.ts"
import { visibleToolArgs } from "./humanize-gw.ts"

// L0 画像 onboarding：账户还没有任何确认过的画像时，引导 agent 用 question 工具
// 以选择题采集画像（PM 原则：别让用户动脑写表单）。答案存 pendingProfile，
// 下次建会话时作为临时画像注入（站点 DB 落库前的过渡方案）。
export const PROFILE_ONBOARDING_DIRECTIVE = [
  "这个账户还没有画像记录。开场简短欢迎一句，先问用户今天想做什么。",
  "画像信息（行业/常做素材/风格偏好）在对话中自然了解即可，不要用 question 工具刻意采集，更不要一次问多道题。",
  "若用户直接说出任务，直接开工，别问画像。",
].join("\n")

// ── S7（2026-08-29）：用户级 Settings（罪状6 网关侧真实 Adapt）─────────────
// 存 sessions.db user_settings 表（key 维度，owner_key 与 sessions 表同一 key、
// 同一归一化方式），重启不丢。GET 无记录回默认值；POST 部分更新、非法值 400。
// Adapt 两条腿：
//   1. system 指令：persona/cost_mode 每轮注入 promptBody.system（不是只首轮；
//      balanced 不注入成本线）。
//   2. 等待容忍窗：persona=thoughtful 时 ack/心跳延迟 ×1.5（思考本来就久，
//      30s 就说「收到」是骚扰）；实现为投递时按 settings 计算延迟，不改全局常量。
// 模型思考强度（cost_mode → 真实模型切换）本期不落地，如实原因见任务报告：
// opencode.jsonc 无第二个可用模型、有效配置 small_model 与主模型相同
// （b-ai/glm-5.3-flash），PATCH /session/:id 200 但 model 无落地证据。
const DEFAULT_USER_SETTINGS: UserSettingsShape = { interrupt_mode: "steer", persona: "efficient", cost_mode: "balanced", interaction_mode: "preset" }
// 野兽模式开关（MOE 改革，2026-09-08）：settings 布林栏，缺省=false（零回归）。
// 不入 USER_SETTINGS_ENUMS（那是枚举字串栏白名单）；POST 专门放行本栏（仅接受
// 真布林），sanitize 显式列出栏位、缺栏=保持现值。
// 记忆开关（2026-11-06，对标 ChatGPT「引用保存的记忆／参考聊天记录」与 Codex use_memories／generate_memories 分离）：
// memory_use=false → 不注入／不召回该账号的私有记忆、历史对话；memory_generate=false → 不写新私有记忆、
// 不入历史索引、批次跳过。缺省（未存）一律视为 true；只有显式 false 才落盘。
export type UserSettingsShape = { interrupt_mode: string; persona: string; cost_mode: string; interaction_mode: string; beast_mode?: boolean; memory_use?: boolean; memory_generate?: boolean }
export const USER_SETTINGS_ENUMS: Record<Exclude<keyof UserSettingsShape, "beast_mode" | "memory_use" | "memory_generate">, readonly string[]> = {
  interrupt_mode: ["steer", "queue"],
  persona: ["efficient", "thoughtful"],
  cost_mode: ["economy", "balanced", "premium"],
  interaction_mode: ["collaborate", "preset", "auto"],
}

/** 任意输入 → 合法 settings（非法栏位值一律回落默认，写入路径另有 400 校验）。 */
export function normalizeUserSettings(raw: unknown): UserSettingsShape {
  const s: UserSettingsShape = { ...DEFAULT_USER_SETTINGS }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>
    for (const k of Object.keys(USER_SETTINGS_ENUMS) as Exclude<keyof UserSettingsShape, "beast_mode" | "memory_use" | "memory_generate">[]) {
      const v = r[k]
      if (typeof v === "string" && USER_SETTINGS_ENUMS[k].includes(v)) s[k] = v
    }
  }
  return s
}

/** 性格 → 等待容忍倍率：thoughtful ×1.5，efficient（及未知值）默认 1。 */
export function personaPatienceMul(state: SessionState): number {
  return loadUserSettings(state.apiKey)?.persona === "thoughtful" ? 1.5 : 1
}

// GET /agent/v1/sessions/:id — 会话恢复端点（重启后历史仍在的读取路径）。
// 历史从 opencode（权威存储）读取；getOwnedSession 内含 DB lazy reload，
// 因此进程重启后仍可解析。只读，不改任何状态、不动 CORS/SSE/ticket 行为。
export async function handleGetSession(key: string, id: string): Promise<Response> {
  const state = getOwnedSession(key, id)
  if (!state) return jsonError(404, "session not found", "not_found", "not_found")
  try {
    const res = await opencodeFetch(`/session/${state.opencodeSessionId}/message`, {
      timeoutMs: 15_000,
    })
    if (!res.ok) {
      // upstream opencode session 已不在（被外部清理等）：仍回会话元数据，标记历史不可用。
      return Response.json({
        session_id: id,
        opencode_session_id: state.opencodeSessionId,
        history_available: false,
        message_count: 0,
        messages: [],
      })
    }
    const raw = await res.json()
    // 与 /messages 同口径：经 slimHistoryMessages 过滤后再投影，避免本端点原样回传 system/developer/内部指令。
    const slim = slimHistoryMessages(Array.isArray(raw) ? raw : [])
    const messages = slim.map((m) => {
      const msg = m as { info?: { role?: string }; parts?: Array<{ type?: string; text?: string }> }
      const parts = Array.isArray(msg.parts) ? msg.parts : []
      return {
        role: msg.info?.role ?? "unknown",
        created_at: null as number | null,
        text: parts
          .filter((p) => p.type === "text" && typeof p.text === "string")
          .map((p) => p.text as string)
          .join("\n")
          .slice(0, 20_000),
        has_tool_parts: parts.some((p) => p.type === "tool"),
      }
    })
    return Response.json({
      session_id: id,
      opencode_session_id: state.opencodeSessionId,
      history_available: true,
      message_count: messages.length,
      messages,
    })
  } catch {
    return jsonError(502, "opencode backend unreachable", "backend_unreachable", "backend_error")
  }
}

/** 最小只读会话运行态（MCP 导演完成判定用）。白名单字段，不含内部凭证。 */
export async function handleGetSessionStatus(key: string, id: string): Promise<Response> {
  const state = getOwnedSession(key, id)
  if (!state) return jsonError(404, "session not found", "not_found", "not_found")
  const status = resolveSessionRuntimeStatus(state)
  const pending_questions = state.pendingQuestions?.size ?? 0
  const pending_confirms = state.pendingConfirms?.size ?? 0
  // 2026-11-01 MCP 假完成修复：主回合 idle ≠ 任务完成——异步子代理／生成任务仍在跑时，
  // 只读投影既有 sessions-core 数据（不改 status 三态口径，与 GET /sessions 列表一致）。
  const active_children = liveChildCount(state.sessionId)
  const inflight_generations = state.sessionTasks
    ? [...state.sessionTasks.values()].filter((t) => t.status === "queued" || t.status === "running").length
    : 0
  // 确认卡明细：与 SSE confirm.request 同口径（request_id / amount_coins / description），
  // 外加 ledger 上既有 model / task_id；charge=false 为非扣费闸（协作/计划/目标），金额恒 0。
  const pending_confirm_items = [...(state.pendingConfirms?.entries() ?? [])].map(([request_id, c]) => ({
    request_id,
    charge: !!c.ledger,
    amount_coins: c.ledger?.amount_coins ?? 0,
    model: c.ledger?.model ?? null,
    task_id: c.ledger?.task_id ?? null,
    description: c.description ?? null,
  }))
  // 2026-11-04 H11：question 卡明细（与 SSE question.request 同口径，白名单＋截断）。
  // 外部 agent（MCP）只拿到 pending_questions 计数时看不到题面／选项，无法在 QUESTION_ASSUME_MS
  // 超时前作答（job 8606e683：超预算四选一请示 3 分钟后 expired_without_consent）。
  const clip = (v: unknown, n: number): string | null => (typeof v === "string" ? v.slice(0, n) : null)
  const pending_question_items = [...(state.pendingQuestions?.values() ?? [])].slice(0, 10).map((q) => ({
    request_id: q.requestId,
    questions: (Array.isArray(q.questions) ? q.questions : []).slice(0, 10).map((x) => ({
      header: clip(x?.header, 200),
      question: clip(x?.question, 2000) ?? "",
      options: (Array.isArray(x?.options) ? x.options : []).slice(0, 12).map((o) => ({
        label: clip(o?.label, 300) ?? "",
        description: clip(o?.description, 800),
      })),
    })),
  }))
  let recent_approved_coins = 0
  for (const rec of state.resolvedConfirms?.values() ?? []) {
    if (rec.outcome === "approved" && typeof rec.amount_coins === "number") recent_approved_coins += rec.amount_coins
  }
  const backgroundBusy = active_children > 0 || inflight_generations > 0
  const phase =
    status === "waiting"
      ? "awaiting_input"
      : status === "running"
        ? "running"
        : backgroundBusy
          ? "background_running"
          : "idle"
  return Response.json({
    session_id: id,
    opencode_session_id: state.opencodeSessionId,
    status,
    phase,
    terminal: status === "idle" && !backgroundBusy,
    pending_questions,
    pending_confirms,
    active_children,
    inflight_generations,
    pending_confirm_items,
    pending_question_items,
    recent_approved_coins,
    last_turn_active_at: state.lastTurnActiveAt ?? 0,
    last_activity_at: state.lastActivityAt ?? null,
    title: state.sessionTitle ?? null,
  })
}

// P1-E1：对话 transcript 端点。真源是 opencode（gateway 不另存 messages，
// 见 L3496 注释——那是第二份会漂移的历史副本）。返回轻量结构：每条 message
// 只保留 role + text/tool parts，tool part 带完整 input（prompt/lora/model/
// size 在此），供前端「存为资产」提取真配方。输出/图片等重 payload 一律不带。
// GET /agent/v1/sessions/:id/messages — 全量历史端点（2026-09-12 永久保留改造）。
// 鉴权与 GET /agent/v1/sessions/:id 完全同构：Bearer 闸门 + getOwnedSession（owner 校验 +
// DB lazy hydrate，reaped/重启后的 row 可读）。返回带游标的物件（前端契约）：
//   { messages: <opencode 消息瘦身阵列（同构 [{info,parts}]，栏位白名单）>, event_counter: <当前计数器>,
//     replay_first_id: <replayBuffer 最旧帧 id，无缓冲则 null> }
// event_counter 给前端做 SSE 续传游标：restore 全史后 openConnection(counter) 只接增量。
// 上游不可达/非 2xx/会话无 messages → 200 且附 fallback:"replay_only"（前端退回回放兜底）。
// 瘦身：前端唯一消费者 normalizeOpenCodeMessages 只读 info.role + text/reasoning/tool/file
// 四类 part 的少数栏位（实测 tool.state.output/metadata 与 info 冗余栏位占 payload ~80%），
// 白名单外栏位一率删除；输出保持 [{info,parts}] 同构契约，未知 part 型别整块丢弃。
// 防呆：读路径宁跳不炸——任何单则/单 part 处理异常只丢弃该项，函数永不抛错。
// GW_TOKEN_RE 带 g 旗标：String.replace 全域抹除安全，但 .test()/.exec() 会因
// lastIndex 残留而误判；需要「位置判据」时在函数内惰性构造无 g 副本。
// 2026-10-18 TDZ 修复：顶层读 GW_TOKEN_RE.source 会在单独 import messages-gw 的
// 循环依赖里触发未初始化绑定。改为呼叫时读取，模块求值阶段不碰该绑定。
function gwTokenNoG(): RegExp {
  return new RegExp(GW_TOKEN_RE.source, "i")
}

/** 0918：剥掉网关注入的 user 讯息尾端 payload（野兽帧等，见
 *  appendSystemPayloadToTurnTail）。只用在显示读路径（slimHistoryMessages）；
 *  模型上下文由 opencode 持有、不经此函式，故不影响模型看到的内容。
 *  2026-10-11 收紧：真注入件恒为「标记＋紧随其后的网关凭证 ⟦gw:<nonce>⟧」，
 *  仅此形状才从标记处截断；标记后无凭证＝用户自写的同形标题行，原样返回，
 *  不吃掉其后正文（Hacker 实证：用户写标记会截断自己消息后半段）。
 *  2026-10-11 边角补正：改用「扫描第一个后面（允许空白）紧跟网关凭证的标记」，
 *  而不是只看第一个标记——边界：用户自写的同形标记（后无凭证）不截断、其后正文保留；
 *  该标记之后若真有注入块（带凭证）→ 从真注入块那处截断（用户气泡不再露出内部注入正文）。
 *  2026-10-18：无凭证的资料块（模板偏好等）使用 TAIL_DATA_MARKER，恒定可从标记处剥离。
 *  找不到可剥离标记＝原样返回（零回归）。 */
export function stripTailInjectedPayload(text: string): string {
  // 资料块无凭证，但标记是网关专属：先按它截断。
  const dataMarker = TAIL_DATA_MARKER.trim()
  const dataAt = text.indexOf(dataMarker)
  if (dataAt >= 0) text = text.slice(0, dataAt).trimEnd()
  const marker = TAIL_PAYLOAD_MARKER.trim()
  // 逐次寻找标记出现处；每处只看其后（允许空白）是否紧跟凭证（位置判据用无 g 副本，
  // 该副本无 g 旗标故 .exec 无 lastIndex 残留）。第一个带凭证的标记＝真注入起点。
  let from = 0
  for (;;) {
    const i = text.indexOf(marker, from)
    if (i < 0) return text
    const rest = text.slice(i + marker.length).replace(/^\s*/, "")
    const m = gwTokenNoG().exec(rest)
    if (m && m.index === 0) return text.slice(0, i).trimEnd()
    // 该标记后无凭证（用户自写）：跳过它，继续找后面真正带凭证的标记。
    from = i + marker.length
  }
}

export function slimHistoryMessages(msgs: unknown[]): unknown[] {
  const out: unknown[] = []
  for (const rawMsg of msgs) {
    try {
      if (rawMsg === null || typeof rawMsg !== "object" || Array.isArray(rawMsg)) continue
      const msg = rawMsg as Record<string, unknown>
      const infoSrc = msg.info !== null && typeof msg.info === "object" && !Array.isArray(msg.info)
        ? (msg.info as Record<string, unknown>)
        : null
      const info: Record<string, unknown> = {}
      if (infoSrc) {
        if (typeof infoSrc.id === "string") info.id = infoSrc.id
        if (typeof infoSrc.role === "string") info.role = infoSrc.role
      }
      const partsSrc = Array.isArray(msg.parts) ? (msg.parts as unknown[]) : []
      // 2026-10-31：compaction 摘要讯息（及其触发讯息）实时从不上屏 → 历史整条丢弃（同一判据）。
      if (isCompactionSummaryInfo(infoSrc) || partsSrc.some((p) => !!p && typeof p === "object" && (p as { type?: unknown }).type === COMPACTION_PART_TYPE)) continue
      const headText = partsSrc.map((p) => {
        const q = p as Record<string, unknown> | null
        return !!q && q.type === "text" && typeof q.text === "string" ? q.text : ""
      }).find((t) => t.trim().length > 0)
      // 进度 / 回报队列 / 阻塞 / 提问：不进客户端历史。模型上下文仍在 opencode，不经这里。
      if ((info.role === "user" || info.role === "system") && isHiddenSubagentBusText(headText)) continue
      // H14 补完：user 讯息为系统唤醒文本 → 历史回放呈现为 system（显示层，不改模型上下文）。
      if (info.role === "user" && isSystemWakeText(headText)) info.role = "system"
      // 2026-10-23：客户端历史只暴露产品可见角色。developer / 非唤醒 system / 耐久收件箱等机制文一律不回传。
      // 子代理完成/失败唤醒（已改写成 system）保留，供前端还原 subagent_result。
      if (info.role === "developer") continue
      if (info.role === "system") {
        if (!isSystemWakeText(headText)) continue
      }
      if (info.role === "user" && isInternalMechanismText(headText)) continue
      const parts: unknown[] = []
      for (const rawPart of partsSrc) {
        try {
          if (rawPart === null || typeof rawPart !== "object" || Array.isArray(rawPart)) continue
          const part = rawPart as Record<string, unknown>
          const type = part.type
          if (type === "text" || type === "reasoning") {
            // 0918：历史端点是「显示」通道——剥掉网关附在 user 讯息尾端的注入
            // payload（野兽帧等，见 appendSystemPayloadToTurnTail），否则用户
            // 气泡会被 17.2k 字的派遣协议正文灌爆。模型上下文由 opencode 持有、
            // 不经本函式，故剥除不改变模型看到的内容（纯显示层过滤）。
            if (type === "text" && (info.role === "user" || info.role === "system") && typeof part.text === "string") {
              // 2026-10-10：历史端点是用户可见的显示通道，出站文字同样过一次 T2S
              // 收口（SSE 帧已由 sse-core 收口，此端点原样透传 opencode 存储文本，
              // 刷新/重进会话时模型正文会从简体变回繁体）。仅对非 user 讯息转换，
              // 用户自己输入的文字逐字保留；转换在剥离之后进行。
              let text = stripSystemReminders(stripTailInjectedPayload(part.text))
              if (info.role === "system") text = clientVisibleWakeText(text)
              // 2026-10-11 缺口C：顺序＝先剥离尾端注入块、再抹除会话凭证 ⟦gw:<nonce>⟧、
              // 最后才 T2S。真注入块与模型复述会把会话级凭证/内部提示原文写进存储文本，
              // 而历史端点是用户可见通道（SSE 干净、只有此处漏）。凭证一律抹为空串
              // （不换成「已移除」字样：不在用户正文里发明文字）。
              text = text.replace(GW_TOKEN_RE, "")
              // 编排注入的 user 消息（子代理轮询/唤醒指令）会带工作区绝对路径；用户本人不会输入这个前缀。
              if (info.role === "user") text = text.replace(OPT_HARNESS_PATH_RE, "（内部存档）")
              if (info.role !== "user") text = t2sVisibleText(text)
              // 剥离后为空串：该 text part 的内容全部是网关注入（无 text part 的罕见分支里，
              // nudge 以标记开头被整段截掉）——整块丢弃，避免前端渲染出空气泡。
              if (text.length === 0) continue
              parts.push({ ...part, text })
              continue
            }
            if (typeof part.text === "string") {
              // 非上述分支的 text/reasoning（含 assistant 正文与 assistant/user 的 reasoning）：
              // 同样抹除凭证；非 user 再过 T2S，user 自己输入的文字逐字保留（凭证除外）。
              let text = stripSystemReminders(part.text).replace(GW_TOKEN_RE, "")
              if (type === "text" && info.role === "assistant") {
                // 2026-10-31：与实时同口径——实时正文经 emitSanitizedDelta 的 stripOutboundFeed/Flush
                //（内部章节、英文内部思考、/opt/agent-harness 路径→「（内部存档）」、繁→简）再过
                // scrubVisibleFrame("message.delta")；历史对整段正文跑同一串函数。
                const strip: PartStripState = { pending: "", suppress: false, fence: false, sawEnglish: false }
                text = stripOutboundFeed(strip, text) + stripOutboundFlush(strip)
                const scrubbed = scrubVisibleFrame("message.delta", { text }) as { text?: unknown }
                if (typeof scrubbed.text === "string") text = scrubbed.text
              } else if (info.role !== "user") text = t2sVisibleText(text)
              if (text.length === 0) continue
              parts.push(text === part.text ? part : { ...part, text })
              continue
            }
            parts.push(part)
            continue
          }
          if (type === "file") {
            const f: Record<string, unknown> = { type: "file" }
            for (const k of ["url", "mime", "filename", "size"] as const) {
              if (part[k] === undefined) continue
              // 2026-11-29：网关为模型内联的 data: base64（图/音频，单段可达数 MB）只属于模型上下文；
              // 前端 isPublicUrl 本就丢弃非 http(s) 的 file part，原样回传＝纯跨境浪费（实测 3.9MB/会话）。
              if (k === "url" && !(typeof part.url === "string" && /^https?:\/\//i.test(part.url))) continue
              f[k] = part[k]
            }
            parts.push(f)
            continue
          }
          if (type === "tool") {
            const stSrc = part.state !== null && typeof part.state === "object" && !Array.isArray(part.state)
              ? (part.state as Record<string, unknown>)
              : null
            const st: Record<string, unknown> = {}
            const name = typeof part.tool === "string" ? part.tool : typeof part.name === "string" ? part.name : undefined
            // 2026-10-31：模型自修类（未提交、改参数再调）整个 part 丢弃——与实时 model_self_fix 同一判定。
            // error 态看 state.error；completed 态看 state.output 的 {ok:false, error}。
            if (stSrc) {
              const rawErr = stSrc.status === "error"
                ? stSrc.error
                : stSrc.status === "completed" && typeof stSrc.output === "string" && stSrc.output.includes('"ok"')
                  ? parseToolOutput(stSrc.output)
                  : null
              const failedOutput = stSrc.status !== "completed" || (rawErr !== null && (rawErr as { ok?: unknown }).ok === false)
              if (rawErr != null && failedOutput && isModelSelfFixError(rawErr)) continue
            }
            if (stSrc) {
              if (stSrc.status !== undefined) st.status = stSrc.status
              // 与实时 tool.invoke 同一出口 visibleToolArgs：挽具内部 → 省略；服务端绝对路径 → 文件名。
              if (stSrc.input !== undefined) {
                const s = visibleToolArgs(name ?? "", stSrc.input)
                if (s) st.input = s
              }
              // 2026-10-31：失败原文与实时 SSE 同一权威 visibleToolError；自修类（""）不写 st.error＝不出红字。
              const rawErr =
                typeof stSrc.error === "string"
                  ? stSrc.error
                  : stSrc.error !== null && typeof stSrc.error === "object" && !Array.isArray(stSrc.error)
                    ? (stSrc.error as Record<string, unknown>).message
                    : undefined
              if (typeof rawErr === "string" && rawErr.length > 0) {
                const visible = visibleToolError(name ?? "?", rawErr, "history")
                if (visible) st.error = typeof stSrc.error === "string" ? visible : { message: visible }
              }
            }
            const tool: Record<string, unknown> = { type: "tool", state: st }
            if (name !== undefined) tool.tool = name
            parts.push(tool)
            continue
          }
          // step-start / step-finish / compaction / patch / snapshot / 未知型别：丢弃。
        } catch { /* 单 part 坏数据：跳过 */ }
      }
      // 2026-10-19：纯 nudge 轮次剥离注入后没有任何可见 part——整条丢弃，避免前端空气泡。
      // 只影响显示通道；模型上下文由 opencode 持有，不经本函式。
      if (info.role === "user" && parts.length === 0) continue
      out.push({ info, parts })
    } catch { /* 单则坏数据：跳过 */ }
  }
  return out
}

const HISTORY_CACHE_TTL_MS = 120_000
const HISTORY_CACHE_MAX = 12
const historyPayloadCache = new Map<string, { counter: number; at: number; body: Buffer }>()

export async function handleGetSessionMessages(key: string, id: string, limit?: number): Promise<Response> {
  const state = getOwnedSession(key, id)
  if (!state) return jsonError(404, "session not found", "not_found", "not_found")
  const cursor = {
    event_counter: state.eventCounter,
    replay_first_id:
      state.replayBuffer.length > 0
        ? state.replayBuffer[0] instanceof MergedReplayFrame
          ? state.replayBuffer[0].firstId
          : state.replayBuffer[0].id
        : null,
  }
  try {
    // 2026-11-29：大会话 opencode 返回 18–22MB，解析＋瘦身＋gzip 实测 1–2s。消息只经事件变动
    // （event_counter 单调递增），同游标且 2 分钟内的重复加载直接回上次压好的字节。
    if (limit !== undefined) {
      // 懒加载首屏：只取最近 limit 条（opencode 原生 ?limit，约 50ms），partial=true 表示前面还有更早的；
      // 没有更早的（总数 ≤ limit）则 partial=false，客户端不必再拉全史。
      const tailRes = await opencodeFetch(`/session/${state.opencodeSessionId}/message?limit=${limit}`, { timeoutMs: 15_000 })
      if (!tailRes.ok) return Response.json({ messages: [], ...cursor, fallback: "replay_only" })
      const tailMsgs: unknown = await tailRes.json()
      if (!Array.isArray(tailMsgs) || tailMsgs.length === 0) return Response.json({ messages: [], ...cursor, fallback: "replay_only" })
      const partial = !!tailRes.headers.get("x-next-cursor")
      return new Response(gzipSync(Buffer.from(JSON.stringify({ messages: slimHistoryMessages(tailMsgs), ...cursor, partial }))), {
        headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
      })
    }
    const hit = historyPayloadCache.get(id)
    if (hit && hit.counter === state.eventCounter && Date.now() - hit.at < HISTORY_CACHE_TTL_MS) {
      historyPayloadCache.delete(id)
      historyPayloadCache.set(id, hit) // LRU 触摸
      return new Response(hit.body, { headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" } })
    }
    const res = await opencodeFetch(`/session/${state.opencodeSessionId}/message`, {
      timeoutMs: 30_000,
    })
    if (!res.ok) {
      return Response.json({ messages: [], ...cursor, fallback: "replay_only" })
    }
    const msgs: unknown = await res.json()
    if (!Array.isArray(msgs) || msgs.length === 0) {
      return Response.json({ messages: [], ...cursor, fallback: "replay_only" })
    }
    // 成功路径体积大（实测单会话 452KB），瘦身后再 gzip 传输；降级路径体积小维持原样。
    const payload = { messages: slimHistoryMessages(msgs), ...cursor }
    const body = gzipSync(Buffer.from(JSON.stringify(payload)))
    // 只缓存以拉取前游标压的字节；拉取期间游标若已前进（有新帧）则不缓存，避免旧快照被当新。
    if (state.eventCounter === cursor.event_counter) {
      historyPayloadCache.delete(id)
      historyPayloadCache.set(id, { counter: cursor.event_counter, at: Date.now(), body })
      while (historyPayloadCache.size > HISTORY_CACHE_MAX) {
        const oldest = historyPayloadCache.keys().next().value
        if (oldest === undefined) break
        historyPayloadCache.delete(oldest)
      }
    }
    return new Response(body, {
      headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
    })
  } catch {
    return Response.json({ messages: [], ...cursor, fallback: "replay_only" })
  }
}
