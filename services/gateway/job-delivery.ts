import { bindGenerationConsumer, generationParent, generationReceipt, generationReceipts, registerGenerationReceipt,
  assertGenerationWorkActive, generationStepDrainRequested, generationWorkControl,
  completeGenerationReceipt, acknowledgeGeneration, notifyGeneration, claimGenerationMessages, renderedGeneration, transferGeneration, reclassifyGenerationKind, generationUserAdmissions, generationMaintenanceEnabled, setGenerationMaintenance, generationProjectAuthorization, knownGenerationOwner } from "./job-store"
import { resolveSession, markDirty } from "./sessions-core"
import { opencodeFetch } from "./opencode-client"
import { beastAgentField } from "./session-lifecycle"
import { withPinnedWakeSystem } from "./pinned-goal.ts"
import { armWatchdogTimer } from "./timers-gw"
import { emitImageDone, emitVideoDone } from "./events-translate"
import { emitImageFailed, emitVideoFailed, emitAudioFailed } from "./media-internal-routes"
import { realpath, stat } from "node:fs/promises"
import { createReadStream } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import { probeMedia } from "./media-quality"
import { PLATFORM_BASE } from "./constants-gateway"
import { resolveCanonicalIdentity } from "./auth-gw"
import { appendLedger, appendLedgerFor, claimLedgerRefunded } from "./quota-ledger.ts"

function parentOf(session: string): any {
  return resolveSession(session) ?? (generationParent(session) ? resolveSession(generationParent(session)!.parent_gw) : undefined)
}
export async function stableGenerationOwnerScope(session: string): Promise<string | undefined> {
  const parent = parentOf(session)
  if (!parent) return undefined
  const identity = await resolveCanonicalIdentity(parent.apiKey)
  const userId = knownGenerationOwner(parent.sessionId, identity.userId || undefined)
  return userId ? `owner:${createHash("sha256").update(`web:${userId}`).digest("hex")}` : undefined
}
export function durableSessionTasks(session: string): any[] {
  const parent = parentOf(session)
  const parentId = parent?.sessionId ?? generationParent(session)?.parent_gw
  return parentId ? generationReceipts(parentId) : []
}
export async function handleGenerationDelivery(req: Request, route: string): Promise<Response> {
  let input: any
  try { input = await req.json() } catch { return Response.json({ ok: false, error: "invalid JSON" }, { status: 400 }) }
  try {
    if (route === "/internal/project-budget") {
      const parent = parentOf(input.session_id || "")
      if (!parent || typeof input.project !== "string" || !input.project.trim()) return Response.json({ ok: false, error: "known owner and project required" }, { status: 409 })
      const ownerScope = await stableGenerationOwnerScope(input.session_id)
      if (!ownerScope) return Response.json({ ok: false, durable: true, authorized: false, error: "trusted stable owner identity unavailable; no new paid submission" }, { status: 503 })
      const scope = `project:${createHash("sha256").update(ownerScope + "\0" + input.project).digest("hex")}`
      const authorization = generationProjectAuthorization(ownerScope, input.project)
      return Response.json({ ok: true, durable: true, scope, authorized: !!authorization, ...(authorization || {}) })
    }
    if (route === "/internal/job-maintenance") {
      if (typeof input.enabled === "boolean") setGenerationMaintenance(input.enabled)
      return Response.json({ ok: true, durable: true, enabled: generationMaintenanceEnabled() })
    }
    if (route === "/internal/job-bind") {
      const parent = resolveSession(input.parent_gw || "")
      if (!parent || !String(input.child_oc || "").startsWith("ses_")) return Response.json({ ok: false, error: "existing parent and child OC required" }, { status: 400 })
      const child = await opencodeFetch(`/session/${input.child_oc}`, { timeoutMs: 5000 })
      const existing = generationParent(input.child_oc)
      const info: any = child.ok ? await child.json() : null
      if (!existing && info?.parentID !== parent.opencodeSessionId && info?.parent_id !== parent.opencodeSessionId)
        return Response.json({ ok: false, error: "unproven child ownership; import existing jobs via tenant-scoped lookup instead" }, { status: 409 })
      // H62：兼容绑定也登记子会话自身 agent（opencode session.agent），收件箱唤醒沿用，不再缺 agent 落内建 build。
      bindGenerationConsumer(input.child_oc, parent.sessionId, parent.opencodeSessionId, typeof info?.agent === "string" && info.agent ? info.agent : undefined)
      return Response.json({ ok: true, durable: true, consumer_available: child.ok, collector_transfer_required: !child.ok })
    }
    if (route === "/internal/job-pending") return Response.json({ ok: true, durable: true, tasks: generationReceipts(undefined, true) })
    if (route === "/internal/job-import") {
      const parent = parentOf(input.session_id || "")
      if (!parent || !input.task_id) return Response.json({ ok: false, error: "existing owner and task_id required" }, { status: 400 })
      // Historical orphan producers do not gain a key or child binding. Verify tenant ownership with a free GET.
      const lookup = await fetch(`${PLATFORM_BASE}/v1/images/${encodeURIComponent(input.task_id)}`, {
        headers: { Authorization: `Bearer ${parent.apiKey}` }, signal: AbortSignal.timeout(15000) })
      if (!lookup.ok) return Response.json({ ok: false, error: "tenant-scoped job ownership could not be verified" }, { status: 409 })
      const task: any = await lookup.json()
      const producer = input.producer_oc || parent.opencodeSessionId
      const consumer = input.consumer_session_id || parent.opencodeSessionId
      if (consumer !== parent.opencodeSessionId && generationParent(consumer)?.parent_gw !== parent.sessionId)
        return Response.json({ ok: false, error: "collector ownership mismatch" }, { status: 403 })
      const receipt = registerGenerationReceipt({ task_id: input.task_id, parent_gw: parent.sessionId, producer_oc: producer,
        consumer_oc: consumer, credential_session_id: parent.opencodeSessionId,
        kind: task.kind?.startsWith("video") ? "video" : input.kind || "image", frame: input.frame, project: input.project,
        requested_count: task.request_config?.n || input.requested_count || 1, size: task.request_config?.size, model: task.model || task.request_config?.model })
      return Response.json({ ok: true, durable: true, task_id: receipt.task_id, delivery_id: `generation:${receipt.task_id}` })
    }
    if (route === "/internal/job-register") {
      if (!input.task_id || !input.session_id || !["image", "video"].includes(input.kind)) return Response.json({ ok: false, error: "task_id/session_id/kind required" }, { status: 400 })
      const parent = parentOf(input.session_id)
      if (!parent) return Response.json({ ok: false, error: "owner mapping unavailable; registration must retry" }, { status: 409 })
      const producer = input.session_id.startsWith("ses_") ? input.session_id : parent.opencodeSessionId
      const consumer = input.consumer_session_id || producer
      if (consumer !== producer && consumer !== parent.opencodeSessionId && generationParent(consumer)?.parent_gw !== parent.sessionId)
        return Response.json({ ok: false, error: "consumer owner mismatch" }, { status: 403 })
      // 2026-10-21：用户取消后不得再登记新生成。已提交任务的责任链不得因取消而断——
      // task_id 已有 receipt 时跳过工作控制闸，直接走 registerGenerationReceipt 的幂等返回；
      // 只有真正的新 task 才 assert。取消错误回 409，其他异常照旧交给外层 503（不吞成成功）。
      if (!generationReceipt(input.task_id)) {
        try {
          assertGenerationWorkActive(parent.sessionId, producer)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (message.startsWith("generation_work_cancelled")) return Response.json({ ok: false, error: message }, { status: 409 })
          throw error
        }
      }
      const receipt = registerGenerationReceipt({ task_id: input.task_id, parent_gw: parent.sessionId,
        producer_oc: producer, consumer_oc: consumer, kind: input.kind,
        model: input.model, cost_coins: input.cost_coins, frame: input.frame, project: input.project, request_id: input.request_id,
        requested_count: input.requested_count || 1, size: input.size, reference_version: input.reference_version, style_version: input.style_version, result_source: input.result_source })
      return Response.json({ ok: true, durable: true, task_id: receipt.task_id, delivery_id: `generation:${receipt.task_id}` })
    }
    const receipt = generationReceipt(input.task_id)
    if (!receipt) return Response.json({ ok: false, error: "job not durably registered" }, { status: 409 })
    if (route === "/internal/job-completion") {
      if (!["succeeded", "failed", "refunded", "cancelled"].includes(input.status)) return Response.json({ ok: false, error: "authoritative terminal status required" }, { status: 400 })
      const artifacts = Array.isArray(input.artifacts) ? input.artifacts : []
      if ((input.status === "succeeded" && !artifacts.length) || artifacts.some((a: any) => typeof a.url !== "string" || !/^https?:\/\//.test(a.url)))
        return Response.json({ ok: false, error: "success requires all public artifact URLs" }, { status: 400 })
      const priorStatus = receipt.status
      const completed = completeGenerationReceipt(input.task_id, input.status, artifacts, { reason: input.reason, cost_coins: input.cost_coins })
      // H31（2026-11-04）：平台事后退款补记。回执先落 failed/cancelled（ledger 已/将记 failed）、后经 poller 晚对账或
      // image_get_result 读到平台 generation_job.status=refunded（平台仅在全额 refund applied 后置此态）→ 当场补记一行
      // refunded＋refund_source=platform_job＋refund_backfill_of=<原终态>。不依赖 drain/父会话可解析/opencode 在线。
      // 幂等：回执 refunded 是终态只转换一次；claimLedgerRefunded 再挡已有 refunded 行（重启从 ledger 尾部种子）与随后
      // drain 重渲染的同 task refunded 行。只写日志：回执、SSE、扣费、退款路径一律不动；写失败不影响本路由回包。
      if (completed.status === "refunded" && (priorStatus === "failed" || priorStatus === "cancelled") && completed.kind !== "message"
        && claimLedgerRefunded(completed.task_id)) {
        const fields = { kind: completed.kind, event: "refunded", refund_source: "platform_job", refund_backfill_of: priorStatus, task_id: completed.task_id }
        try {
          const owner = resolveSession(completed.parent_gw)
          void (owner ? appendLedgerFor(owner, fields)
            : appendLedger({ ts: new Date().toISOString(), user_id: "", session_id: completed.parent_gw, opencode_session_id: completed.consumer_oc, ...fields }))
        } catch (e) { console.error(`[gateway] ledger refund backfill failed: ${e}`) }
      }
      // 只有全部 artifact 的 mimeType 一致时才用介质证据纠正登记 kind；混合类型保留原登记。
      if (input.status === "succeeded" && completed.kind !== "message" && artifacts.length) {
        const mimes = artifacts.map((a: any) => typeof a?.mimeType === "string" ? a.mimeType : "")
        const allVideo = mimes.every((mime: string) => mime.startsWith("video/"))
        const allImage = mimes.every((mime: string) => mime.startsWith("image/"))
        if (allVideo && completed.kind === "image") reclassifyGenerationKind(input.task_id, "video")
        else if (allImage && completed.kind === "video") reclassifyGenerationKind(input.task_id, "image")
      }
      // 同一终态的重复回调不再触发全表扫描。晚到的成功、退款或新产物仍要通知。
      if (completed.status !== priorStatus || JSON.stringify(completed.artifacts) !== JSON.stringify(receipt.artifacts)) {
        requestGenerationDrain(completed.task_id)
      }
      // A durable receipt is not a consumer ACK. Rendering is independently retried by the drain.
      return Response.json({ ok: true, durable: true, task_id: receipt.task_id, acknowledged: !!receipt.observed_at })
    }
    const consumerActor = input.session_id === receipt.consumer_oc
    const parent = consumerActor
      ? { sessionId: receipt.parent_gw, opencodeSessionId: receipt.consumer_oc }
      : parentOf(input.session_id || "")
    if (!parent || parent.sessionId !== receipt.parent_gw) return Response.json({ ok: false, error: "job owner mismatch" }, { status: 403 })
    if (route === "/internal/job-ack") {
      if (!["observed", "downloaded"].includes(input.stage)) return Response.json({ ok: false, error: "stage required" }, { status: 400 })
      let verified: any[] | undefined
      if (input.stage === "downloaded") {
        const urls = Array.isArray(input.artifact_urls) ? input.artifact_urls : []
        if (new Set(urls).size !== urls.length || urls.length !== receipt.artifacts.length || !receipt.artifacts.every((a) => urls.includes(a.url)))
          return Response.json({ ok: false, error: "ACK must include every authoritative artifact exactly once" }, { status: 400 })
        const items = Array.isArray(input.artifacts) ? input.artifacts : []
        if (items.length !== urls.length || new Set(items.map((a: any) => a.url)).size !== items.length)
          return Response.json({ ok: false, error: "download ACK requires every URL/path/hash receipt" }, { status: 400 })
        const workspace = await realpath(process.env.WORKSPACE_ROOT || "/opt/agent-harness/workspace")
        verified = []
        for (const artifact of receipt.artifacts) {
          const item = items.find((a: any) => a.url === artifact.url)
          if (!item || typeof item.path !== "string") throw new Error("artifact path missing")
          const local = await realpath(path.isAbsolute(item.path) ? item.path : path.join(workspace, item.path))
          if (!local.startsWith(workspace + path.sep)) throw new Error("artifact outside shared workspace")
          const info = await stat(local)
          if (!info.isFile() || !info.size) throw new Error("artifact has no downloaded bytes")
          const hash = createHash("sha256")
          for await (const bytes of createReadStream(local)) hash.update(bytes)
          const sha256 = hash.digest("hex")
          if (item.sha256 !== sha256 || item.bytes !== info.size) throw new Error("artifact byte/hash receipt mismatch")
          if (typeof artifact.sha256 === "string" && artifact.sha256.toLowerCase().replace(/^sha256:/, "") !== sha256) throw new Error("downloaded bytes differ from authoritative artifact hash")
          const media = await probeMedia(local)
          if (media.status !== "ok" || !media.video?.width || !media.video.height) throw new Error("downloaded artifact is not a decodable image/video")
          const { width, height } = media.video
          const requestedSize = typeof receipt.size === "string" ? /^(\d+)x(\d+)$/i.exec(receipt.size) : null
          if (receipt.kind === "image" && requestedSize && (width !== Number(requestedSize[1]) || height !== Number(requestedSize[2]))) throw new Error("downloaded image does not meet requested dimensions")
          const authoritativeWidth = typeof artifact.width === "number" && artifact.width > 0 ? artifact.width : null
          const authoritativeHeight = typeof artifact.height === "number" && artifact.height > 0 ? artifact.height : null
          if ((item.width != null && item.width !== width) || (item.height != null && item.height !== height) ||
              (authoritativeWidth != null && authoritativeWidth !== width) || (authoritativeHeight != null && authoritativeHeight !== height))
            throw new Error("artifact dimensions do not match actual bytes")
          verified.push({ ...item, path: local, bytes: info.size, sha256, width, height })
        }
      }
      const actor = input.session_id.startsWith("ses_") ? input.session_id : parent.opencodeSessionId
      if (actor !== receipt.consumer_oc) transferGeneration(receipt.task_id, actor)
      acknowledgeGeneration(receipt.task_id, input.stage, { local_path: input.local_path, artifact_urls: input.artifact_urls, ...(verified ? { downloaded_artifacts: verified } : {}), consumed_by: actor })
      return Response.json({ ok: true, acknowledged: true, stage: input.stage })
    }
    if (route === "/internal/job-transfer") {
      const target = input.consumer_session_id
      if (!target || (target !== parent.opencodeSessionId && generationParent(target)?.parent_gw !== parent.sessionId))
        return Response.json({ ok: false, error: "collector must share job owner" }, { status: 403 })
      transferGeneration(receipt.task_id, target)
      return Response.json({ ok: true, durable: true, task_id: receipt.task_id })
    }
    return Response.json({ ok: false, error: "unknown route" }, { status: 404 })
  } catch (error) {
    // Fail closed for durability, unlike ordinary SSE persistence's fail-open policy.
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "delivery store unavailable" }, { status: 503 })
  }
}

// H62：子会话自身当前 agent——先看 opencode session info 的 agent；没有再取最近一条消息的 agent（user.agent／assistant.agent|mode）。
// 只在 consumer_agent 为 NULL 时调用；读不到返回 undefined（由调用方回退 creator），不抛。
async function consumerSelfAgent(consumer: string, info: any): Promise<string | undefined> {
  if (typeof info?.agent === "string" && info.agent) return info.agent
  try {
    const res = await opencodeFetch(`/session/${consumer}/message`, { timeoutMs: 5000 })
    if (!res.ok) return undefined
    const msgs: any = await res.json()
    if (!Array.isArray(msgs)) return undefined
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]?.info
      const a = m?.agent || (m?.role === "assistant" ? m?.mode : undefined)
      if (typeof a === "string" && a && a !== "compaction") return a
    }
  } catch { /* 读不到即回退 */ }
  return undefined
}
let draining = false
let fullDrainQueued = false
let drainScheduled = false
const changedTaskIds = new Set<string>()

function requestGenerationDrain(taskId: string): void {
  changedTaskIds.add(taskId)
  schedulePendingDrain()
}

function schedulePendingDrain(): void {
  if (draining || drainScheduled || (!fullDrainQueued && !changedTaskIds.size)) return
  drainScheduled = true
  queueMicrotask(() => {
    drainScheduled = false
    if (fullDrainQueued || changedTaskIds.size) void drainGenerationInbox(!fullDrainQueued)
  })
}

// 只有定时恢复请求全量扫描。全量覆盖开始前的增量，运行中到达的 ID 留给下一批。
export async function drainGenerationInbox(incremental = false): Promise<void> {
  if (draining) {
    if (!incremental) fullDrainQueued = true
    return
  }
  draining = true
  const ids = incremental ? [...changedTaskIds] : undefined
  changedTaskIds.clear()
  fullDrainQueued = false
  try {
    // 2026-11-04 出图不交付根因：此前过滤把「已 ACK」的收据整条挡在渲染循环外——子代理/主模型
    // image_get_result（自己 POST job-completion）→ image_result_download（ACK downloaded）几秒内走完，
    // 早于 10s 的 drain tick ⇒ 收据永远进不了渲染分支 ⇒ 整条 SSE 无 image.done（扣了钱、图在 task 里、聊天无图）。
    // 渲染（SSE 展示副作用）与 ACK（模型已取件）是两件事：终态且 !rendered_at 一律进循环渲染；
    // 唤醒通知仍只给「未 ACK」的（见循环内 acked 判定）。
    const candidates = ids ? ids.flatMap((id) => generationReceipt(id) ?? []) : generationReceipts()
    const receipts = candidates.filter((r) => !["queued", "running", "unknown"].includes(r.status) &&
      ((!r.rendered_at && Date.now() - Math.max(r.created_at || 0, r.updated_at || 0) < 3600_000 && !!resolveSession(r.parent_gw)) ||
        (r.kind === "image" && r.artifacts.length ? !(r.downloaded_at || r.observed_at) : !r.observed_at)))
    if (!receipts.length) return
    const statusesResponse = await opencodeFetch("/session/status", { timeoutMs: 5000 })
    if (!statusesResponse.ok) return
    const statuses: any = await statusesResponse.json()
    const groups = new Map<string, typeof receipts>()
    for (const receipt of receipts) {
      // SSE is a display side effect; the durable inbox remains unread until tool ACK.
      const parent = resolveSession(receipt.parent_gw)
      if(receipt.resume_intent_version!==undefined) {
        const intent=generationWorkControl(receipt.parent_gw)
        if(intent.cancelled || intent.version!==receipt.resume_intent_version) continue
      }
      if (parent && !receipt.rendered_at) {
        if (receipt.artifacts.length) {
          for (const [index, artifact] of receipt.artifacts.entries()) {
            const cost = index === 0 ? receipt.cost_coins : 0
            if (receipt.kind === "video") await emitVideoDone(parent, artifact.url, cost, receipt.task_id)
            else await emitImageDone(parent, artifact.url, cost, receipt.task_id)
          }
        } else if (receipt.kind !== "message") {
          const refunded = receipt.status === "refunded"
          const reason = receipt.reason || receipt.status
          if (receipt.kind === "video") emitVideoFailed(parent, receipt.task_id, reason, refunded)
          else if (receipt.kind === "audio") emitAudioFailed(parent, receipt.task_id, reason, refunded)
          else emitImageFailed(parent, receipt.task_id, reason, refunded)
        }
        renderedGeneration(receipt.task_id)
      }
      // 已被模型取件 ACK 的收据只补渲染，不再唤醒（避免对已处理结果重复投递收件箱）。
      if (receipt.kind === "image" && receipt.artifacts.length ? (receipt.downloaded_at || receipt.observed_at) : receipt.observed_at) continue
      if (generationMaintenanceEnabled() || generationStepDrainRequested()) continue
      // 消息通知不是待下载媒体：已提交或结果未知的通知永不定时重投，保留真实 ACK 状态。
      if (receipt.kind === "message" && receipt.notified_at !== null) continue
      // 2026-10-23：过时通知硬闸——notify 次数封顶后不再唤醒（避免用户走后 12h 地板无限烧 token）。
      const NOTIFY_HARD_CAP = 10
      const count = receipt.notify_count || 0
      if (count >= NOTIFY_HARD_CAP) continue
      // 已通知过且父会话无 SSE 客户端（用户已离开）→ 推迟重投；用户重连后下一轮 drain 会再投一次。
      if (receipt.notified_at) {
        const live = resolveSession(receipt.parent_gw)
        if (!live || live.clients.size === 0) continue
      }
      // An accepted prompt is not an ACK. Back off exponentially, then keep a 12h floor so nothing is silently lost.
      const backoff = count >= 8 ? 12*3600_000 : Math.min(12*3600_000, 10*60_000 * 2 ** Math.max(0, count - 1))
      if (receipt.notified_at && Date.now() - receipt.notified_at < backoff) continue
      if (statuses[receipt.consumer_oc]?.type && statuses[receipt.consumer_oc].type !== "idle") continue
      if (parent?.opencodeSessionId === receipt.consumer_oc && (parent.lastTurnActiveAt || 0) > 0) continue
      // H46：主会话 consumer（非子代理绑定）但父网关会话解析不到（parent_gw 空 / 网关行已删）时，收件箱请求体既拿不到
      // beastAgentField 也没有 consumer_agent，会落 opencode 内建 build（无 Eimu 人设、84 工具）。不唤醒，收据保持未读，待父会话可解析再投。
      if (!parent && !generationParent(receipt.consumer_oc)) continue
      const group = groups.get(receipt.consumer_oc) || []
      group.push(receipt); groups.set(receipt.consumer_oc, group)
    }
    for (const [consumer, group] of groups) {
      // A gone child transfers durably to the same-owner parent collector; transient errors never transfer.
      const exists = await opencodeFetch(`/session/${consumer}`, { timeoutMs: 5000 })
      if (!exists.ok) {
        if (exists.status === 404) for (const receipt of group) {
          const parent = resolveSession(receipt.parent_gw)
          if (parent && parent.opencodeSessionId !== consumer) transferGeneration(receipt.task_id, parent.opencodeSessionId, "original consumer missing; same-owner parent collector")
        }
        continue
      }
      const consumerInfo: any = await exists.json()
      if (consumerInfo.time?.archived || consumerInfo.time_archived) {
        for (const receipt of group) {
          const parent = resolveSession(receipt.parent_gw)
          if (parent && parent.opencodeSessionId !== consumer) transferGeneration(receipt.task_id, parent.opencodeSessionId, "original consumer archived; same-owner parent collector")
        }
        continue
      }
      const parent = resolveSession(group[0].parent_gw)
      // H62：非主会话 consumer 的 agent 回退链：consumer_agent → 子会话自身当前 agent（session info／最近消息）→ creator。
      // 修前 consumer_agent 为 NULL 时请求体无 agent ⇒ opencode 1.18 落 defaultInfo()＝内建 build（而不是会话当前 agent）。
      // 不回退父会话 beastAgentField：生产 NULL 行 400/585 的父会话是 orchestrator，而子会话本身是 build——给子会话塞 orchestrator 会换人设并嵌套派工。
      // 必须在 admission 检查之前算完（下面「admission→claim→send 之间不 await」不变量）。不带 model。
      const childAgent = parent?.opencodeSessionId === consumer ? undefined
        : (generationParent(consumer)?.consumer_agent || await consumerSelfAgent(consumer, consumerInfo) || "creator")
      // No await between admission, the durable claim and sending: an accepted user turn wins.
      if (generationStepDrainRequested() || generationMaintenanceEnabled() || generationUserAdmissions.has(consumer) || (parent?.opencodeSessionId === consumer && (parent.lastTurnActiveAt || 0) > 0)) continue
      const currentIntent=generationWorkControl(group[0].parent_gw)
      if(group.some(receipt=>receipt.resume_intent_version!==undefined&&(currentIntent.cancelled||currentIntent.version!==receipt.resume_intent_version))) continue
      const claimed = new Set(claimGenerationMessages(group.filter((r) => r.kind === "message").map((r) => r.task_id), consumer))
      const pending = group.filter((r) => r.kind !== "message" || claimed.has(r.task_id))
      if (!pending.length) continue
      const jobs = pending.map((r) => ({ task_id: r.task_id, status: r.status, frame: r.frame, project: r.project,
        kind: r.kind, artifacts: r.artifacts, ...(r.kind === "message" ? { content: r.content } : {}),
        download_tool: r.artifacts.some((a) => typeof a?.mimeType === "string" && a.mimeType.startsWith("video/")) ? "video_fetch" : "image_result_download",
        delivery_id: `generation:${r.task_id}` }))
      // P3-A1：完整 jobs 仍供 claim/notify 逻辑字段来源；wake 正文只给短列表，禁止 JSON.stringify(jobs) 进模型上下文。
      const jobLines = jobs
        .map((j) => `- task_id=${j.task_id} delivery_id=${j.delivery_id} kind=${j.kind} status=${j.status} download_tool=${j.download_tool}`)
        .join("\n")
      const text = `【生成结果耐久收件箱】收到 ${jobs.length} 个终态结果。这是后台自动送达的内部回执，严禁向用户复述「已处理在途通知」「收到收件箱」「task_id=…」或原样抄送任务编号。完成读取/下载确认后，只把真正做好的作品（用 [标题](URL)）或需要用户处理的问题，用一句自然的人话告诉用户；若后续步骤还没跑完，直接继续推进即可。\n按本批完整 task_id 分组批取，不逐个轮询。image 任务：图已自动送达用户，用 image_get_result {task_ids:[...]} 读取确认即可，不需要下载；只有后续要本地合成/剪辑才用 image_result_download；video 任务用 video_result_fetch {job_ids:"ID1,ID2"} 批量读取确认，再用 video_fetch {task_id} 下载全部 artifact 后确认 downloaded（直链不需要 yt-dlp；不要用 image_result_download 下载视频）。回收工具以 artifact 的真实 mimeType 为准，不以 kind 字面为准；jobs[].download_tool 已标注。kind=message 是耐久兼容通知，直接处理 content 并向 /internal/job-ack 提交 observed，wake: ID 不是平台生成任务。按 task_id/delivery_id 幂等处理，已处理结果不重生成、不重复扣费；失败依真实终态处理，不将等待预算当失败。\n${jobLines}`
      // 主会话 consumer 照旧 beastAgentField（H43）；子会话用上面算好的 childAgent（H62）。H46 孤儿主会话已在分组前跳过。
      const inboxBody = { ...(parent?.opencodeSessionId === consumer ? beastAgentField(parent) : { agent: childAgent }), parts: [{ type: "text", text }] }
      // H19：仅主会话 consumer 挂原始需求钉（子代理 consumer 不挂，与 beastAgentField 同口径）。
      const promptBody = parent?.opencodeSessionId === consumer ? withPinnedWakeSystem(parent, inboxBody) : inboxBody
      let ownTurnGen: number | undefined
      if (parent?.opencodeSessionId === consumer) {
        parent.lastPromptBody = promptBody
        parent.turnGen = (parent.turnGen || 0) + 1
        ownTurnGen = parent.turnGen
        parent.turnTextChars = 0; parent.turnReasoningChars = 0; parent.turnRetries = 0
        parent.turnAborted = false; parent.turnAbortSource = undefined; parent.retryQueued = false
        parent.turnUpstreamError = null; parent.turnToolStarted = false; parent.watchdogRetried = false
        parent.deathDeclared = false; parent.questionAnsweredThisTurn = false
        parent.lastTurnActiveAt = Date.now()
        markDirty(parent)
      }
      let response: Response
      try {
        response = await opencodeFetch(`/session/${consumer}/prompt_async`, { method: "POST", timeoutMs: 10000,
          body: JSON.stringify(promptBody) })
      } catch (error) {
        if (parent && ownTurnGen === parent.turnGen) { parent.lastTurnActiveAt = 0; markDirty(parent) }
        throw error
      }
      if (response.ok) {
        notifyGeneration(pending.map((r) => r.task_id))
        if (parent && ownTurnGen === parent.turnGen) armWatchdogTimer(parent)
      } else if (parent && ownTurnGen === parent.turnGen) {
        parent.lastTurnActiveAt = 0
        markDirty(parent)
      }
    }
  } catch (error) {
    console.error("[gateway] durable generation inbox drain deferred:", error instanceof Error ? error.message : "unavailable")
  } finally {
    draining = false
    schedulePendingDrain()
  }
}
setInterval(() => void drainGenerationInbox(), 10000).unref?.()
