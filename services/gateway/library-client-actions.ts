import { getOwnedSession, resolveSession } from "./sessions-core";
import { subagentParentState } from "./subagent";
import { emitToSession } from "./sse-core";
import { loadHarnessSecurityState, saveHarnessSecurityState } from "./persistence";
import { billingAutoApprovalEnabled } from "./charge-approval-policy";
import { registerGenerationReceipt } from "./job-store";
import { PLATFORM_BASE } from "./constants-gateway";

const ACTIONS = new Set(["open_history", "open_assets", "open_conversations", "open_project", "open_conversation", "export_history", "download_history", "rerun_history", "canvas_asset_approve", "canvas_asset_reject", "canvas_asset_replace", "canvas_asset_regenerate", "canvas_shot_approve", "canvas_shot_reject", "canvas_assets_export", "canvas_shots_export", "canvas_mount_sync"]);
const NAVIGATION = new Set(["open_history", "open_assets", "open_conversations", "open_project", "open_conversation"]);
const waiters = new Map<string, () => void>();
const NS = "library-client-action";
type Receipt = { sessionId: string; action: string; params: Record<string, unknown>; status: "pending" | "executed" | "failed" | "cancelled" | "unknown"; attempt?: number; executionClaimId?: string; result?: unknown };

export async function handleLibraryAction(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.session_id !== "string" || typeof body.id !== "string" || !/^[a-zA-Z0-9_-]{8,120}$/.test(body.id)) return Response.json({ ok: false, error: "invalid_library_action" }, { status: 400 });
  const state = resolveSession(body.session_id) ?? subagentParentState(body.session_id);
  if (!state) return Response.json({ ok: false, error: "session_not_found" }, { status: 404 });
  const params = body.params && typeof body.params === "object" && !Array.isArray(body.params) ? body.params as Record<string, unknown> : {};
  const key = `${state.sessionId}:${body.id}`;
  let row = loadHarnessSecurityState(NS, key);
  if (body.command === "status" || body.command === "cancel" || body.command === "resume") {
    if (!row) return Response.json({ ok: false, error: "operation_not_found" }, { status: 404 });
    const old = row.data as Receipt;
    if (body.command === "cancel" && ["pending", "unknown"].includes(old.status)) {
      // Cancel future work only; unknown downloads/submissions remain explicitly unknown.
      saveHarnessSecurityState(NS, key, { ...old, status: "cancelled", result: { priorResult: old.result, priorStatus: old.status, unknownEffects: !NAVIGATION.has(old.action) } }, row.revision);
      const activeKey = `${state.sessionId}:active`;
      const active = loadHarnessSecurityState(NS, activeKey);
      if (active && (active.data as { id?: string }).id === body.id) saveHarnessSecurityState(NS, activeKey, { id: null }, active.revision);
      emitToSession(state, "tool.progress", { tool: "library_history", done: 0, total: 1, library_cancel: { id: body.id } });
      waiters.get(key)?.();
      row = loadHarnessSecurityState(NS, key)!;
    }
    if (body.command === "resume") {
      if (old.status === "executed") return Response.json({ ok: true, id: body.id, status: old.status, result: old.result });
      if (!NAVIGATION.has(old.action) || !["pending", "unknown", "failed"].includes(old.status)) return Response.json({ ok: false, error: "unsafe_to_replay", status: old.status, result: old.result }, { status: 409 });
      const attempt = (old.attempt ?? 0) + 1;
      saveHarnessSecurityState(NS, key, { ...old, status: "pending", attempt, executionClaimId: undefined, result: undefined }, row.revision);
      row = loadHarnessSecurityState(NS, key)!;
      emitToSession(state, "tool.progress", { tool: "library_history", done: 0, total: 1, library_action: { id: body.id, action: old.action, params: old.params, attempt } });
    }
    const result = row.data as Receipt;
    return Response.json({ ok: true, id: body.id, status: result.status === "pending" ? "unknown" : result.status, result: result.result });
  }
  if (typeof body.action !== "string" || !ACTIONS.has(body.action)) return Response.json({ ok: false, error: "invalid_library_action" }, { status: 400 });
  if (row) {
    const old = row.data as Receipt;
    if (old.action !== body.action || JSON.stringify(old.params) !== JSON.stringify(params)) return Response.json({ ok: false, error: "operation_identity_conflict" }, { status: 409 });
    return Response.json({ ok: old.status === "executed", id: body.id, status: old.status === "pending" ? "unknown" : old.status, result: old.result });
  }
  if (body.action === "rerun_history") {
    const confirmation = typeof params.confirmationId === "string" ? state.resolvedConfirms.get(params.confirmationId) : undefined;
    if (params.confirmationId !== `library-rerun-${body.id}` || confirmation?.outcome !== "approved" || !Number.isFinite(params.approvedCoins) || (confirmation.amount_coins ?? -1) < Number(params.approvedCoins)) return Response.json({ ok: false, error: "rerun_authorization_missing" }, { status: 403 });
  }
  if (body.action === "canvas_asset_regenerate" && !await billingAutoApprovalEnabled(state)) return Response.json({ ok: false, error: "generation_requires_current_full_or_auto_authorization" }, { status: 403 });
  const activeKey = `${state.sessionId}:active`;
  const active = loadHarnessSecurityState(NS, activeKey);
  if (active && (active.data as { id?: string }).id) return Response.json({ ok: false, error: "client_action_in_flight", id: (active.data as { id: string }).id }, { status: 409 });
  saveHarnessSecurityState(NS, activeKey, { id: body.id }, active?.revision ?? 0);
  const receipt: Receipt = { sessionId: state.sessionId, action: body.action, params, status: "pending" };
  saveHarnessSecurityState(NS, key, receipt, 0);
  const finished = new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      const current = loadHarnessSecurityState(NS, key);
      if (current && (current.data as Receipt).status === "pending") {
        const old = current.data as Receipt;
        saveHarnessSecurityState(NS, key, { ...old, status: "unknown", result: { status: "unknown", reason: "client_ack_timeout", priorResult: old.result, message: "客户端未在等待期限内确认；保留操作身份，不能据此判断副作用是否已发生" } }, current.revision);
        const active = loadHarnessSecurityState(NS, activeKey);
        if (active && (active.data as { id?: string }).id === body.id) saveHarnessSecurityState(NS, activeKey, { id: null }, active.revision);
      }
      waiters.delete(key);
      resolve();
    }, 25_000);
    waiters.set(key, () => { clearTimeout(timer); waiters.delete(key); resolve(); });
  });
  emitToSession(state, "tool.progress", { tool: "library_history", done: 0, total: 1, label: "执行资料库操作", library_action: { id: body.id, action: body.action, params } });
  await finished;
  row = loadHarnessSecurityState(NS, key);
  const outcome = row?.data as Receipt;
  return Response.json({ ok: outcome.status === "executed", id: body.id, status: outcome.status === "pending" ? "unknown" : outcome.status, result: outcome.result });
}

export async function handleLibraryActionResult(key: string, sessionId: string, req: Request): Promise<Response> {
  const state = getOwnedSession(key, sessionId);
  if (!state) return Response.json({ ok: false, error: "session_not_found" }, { status: 404 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.id !== "string" || (typeof body.ok !== "boolean" && !["status", "claim"].includes(String(body.command)))) return Response.json({ ok: false }, { status: 400 });
  const operationKey = `${state.sessionId}:${body.id}`;
  const row = loadHarnessSecurityState(NS, operationKey);
  if (!row) return Response.json({ ok: false, error: "operation_not_found" }, { status: 404 });
  const old = row.data as Receipt;
  if ((Number(body.attempt) || 0) !== (old.attempt ?? 0)) return Response.json({ ok: false, error: "operation_attempt_superseded", attempt: old.attempt ?? 0 }, { status: 409 });
  if (body.command === "status" || body.command === "claim") {
    if (body.command === "claim" && ["pending", "unknown"].includes(old.status)) {
      if (typeof body.claimId !== "string" || !/^[\w-]{20,100}$/.test(body.claimId)) return Response.json({ ok: false, error: "invalid_execution_claim" }, { status: 400 });
      if (!NAVIGATION.has(old.action) && old.executionClaimId && old.executionClaimId !== body.claimId) return Response.json({ ok: false, status: "unknown", error: "execution_already_claimed" }, { status: 409 });
      if (!old.executionClaimId) saveHarnessSecurityState(NS, operationKey, { ...old, executionClaimId: body.claimId }, row.revision);
    }
    return Response.json({ ok: true, status: old.status, attempt: old.attempt ?? 0, action: old.action, params: old.params, result: old.result });
  }
  let resultUnknown = (NAVIGATION.has(old.action) && body.ok === false) || (body.result && typeof body.result === "object" && (body.result as { status?: string }).status === "unknown");
  if (old.action === "rerun_history" && body.result && typeof body.result === "object") {
    const receipts = (body.result as { receipts?: Array<{ status?: string; taskId?: string; index?: number }> }).receipts;
    if (receipts !== undefined && (!Array.isArray(receipts) || receipts.length > 8 || receipts.some((r) => !r || typeof r !== "object"))) return Response.json({ ok: false, error: "invalid_receipts" }, { status: 400 });
    const unverified: string[] = [];
    for (const receipt of receipts ?? []) {
      if (receipt.status !== "accepted" || typeof receipt.taskId !== "string") continue;
      let verified = false;
      try {
        if (!Number.isInteger(receipt.index) || receipt.index! < 0 || receipt.index! >= Number(old.params.count)) throw new Error("invalid_submission_index");
        const lookup = await fetch(`${(process.env.EIMU_SITE_BASE || PLATFORM_BASE).replace(/\/+$/, "")}/api/biz/library/history`, { method: "POST", headers: { Authorization: `Bearer ${state.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "task_status", taskId: receipt.taskId, operationId: body.id }), signal: AbortSignal.timeout(15_000) });
        const proof = lookup.ok ? await lookup.json() as { success?: boolean; taskId?: string; operationId?: string; submissionIndex?: number } : null;
        verified = proof?.success === true && proof.taskId === receipt.taskId && proof.operationId === body.id && proof.submissionIndex === receipt.index;
      } catch { /* Missing authority remains unknown; never register client assertions. */ }
      if (!verified) { unverified.push(receipt.taskId); continue; }
      registerGenerationReceipt({ task_id: receipt.taskId, parent_gw: state.sessionId, producer_oc: state.opencodeSessionId, consumer_oc: state.opencodeSessionId, kind: "image", model: (old.params.approvedPlan as { modelId?: string })?.modelId, cost_coins: Number(old.params.approvedCoins) / Number(old.params.count), request_id: `rerun-${body.id}-${receipt.index}`, requested_count: 1, result_source: `library_history_rerun:${body.id}` });
    }
    if (unverified.length) {
      body.result = { ...(body.result as Record<string, unknown>), status: "unknown", reason: "task_ownership_unverified", unverifiedTaskIds: unverified };
      resultUnknown = true;
    }
  }
  if (old.status === "cancelled") return Response.json({ ok: false, error: "operation_cancelled" }, { status: 409 });
  if (!["pending", "unknown"].includes(old.status)) return Response.json({ ok: true, duplicate: true });
  if (body.progress === true && !resultUnknown) {
    saveHarnessSecurityState(NS, operationKey, { ...old, result: body.result }, row.revision);
    return Response.json({ ok: true, status: "pending" });
  }
  saveHarnessSecurityState(NS, operationKey, { ...old, status: resultUnknown ? "unknown" : body.ok ? "executed" : "failed", result: body.result }, row.revision);
  const activeKey = `${state.sessionId}:active`;
  const active = loadHarnessSecurityState(NS, activeKey);
  if (active && (active.data as { id?: string }).id === body.id) saveHarnessSecurityState(NS, activeKey, { id: null }, active.revision);
  waiters.get(operationKey)?.();
  waiters.delete(operationKey);
  return Response.json({ ok: true });
}
