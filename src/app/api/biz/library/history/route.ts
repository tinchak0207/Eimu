import { NextRequest, NextResponse } from "next/server";
import { withVerifiedLibraryRequest } from "@/lib/library/verified-request";
import * as history from "@/app/api/history/route";
import * as item from "@/app/api/history/[id]/route";
import * as shares from "@/app/api/share/route";
import * as assets from "@/app/api/assets/route";
import * as cards from "@/app/api/character-cards/route";
import { normalizeHistoryEntry, type HistoryEntry } from "@/lib/media/history-types";
import { assetPackPayloadFromHistoryEntry } from "@/lib/media/history-card-anchor";
import { buildHistoryRerunPlan, canHistoryEntryRerun } from "@/lib/media/history-rerun";
import { buildLineagePool, entryToLineageView } from "@/lib/media/lineage-view";
import { buildLineageTree } from "@/lib/media/lineage";
import type { CharacterCard } from "@/lib/media/character-cards";
import { prepareLibraryHistoryRerun } from "@/lib/library/history-rerun-plan";
import { getGenerationJobForTenant } from "@/lib/generation-core/job-repository";
import { generationControlPlaneEnabled } from "@/lib/generation-core/database";
import { generationTaskProjection } from "@/lib/generation-core/task-projection";
import { QUOTA_PER_COIN } from "@/lib/billing/quota-constants";

export const runtime = "nodejs";
const error = (message: string, status = 400) => NextResponse.json({ success: false, error: message }, { status });
const QUERY_KEYS = ["keyword", "modelId", "imageSize", "entryKind", "starred", "withImage", "since", "until", "projectId", "cursor", "pageSize", "facets"];

export async function POST(req: NextRequest) {
  return withVerifiedLibraryRequest(req, async (invoke, caller) => {
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b || typeof b.action !== "string") return error("缺少 action");
    if (b.action === "task_status") {
      b.operationId ??= b.operation_id;
      if (typeof b.taskId !== "string" || typeof b.operationId !== "string" || !/^[\w-]{8,120}$/.test(b.operationId)) return error("缺少本次任务身份");
      if (!generationControlPlaneEnabled()) {
        const origin = process.env.GENERATION_CONTROL_PLANE_PROXY_ORIGIN?.replace(/\/+$/, "");
        if (!origin) return error("任务权威库暂不可达，状态未知", 503);
        return fetch(`${origin}/image-control/api/biz/library/history`, { method: "POST", headers: { Authorization: req.headers.get("authorization") ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ action: "task_status", taskId: b.taskId, operationId: b.operationId }), signal: AbortSignal.timeout(15_000) });
      }
      const job = await getGenerationJobForTenant(b.taskId, `web:${caller.userId}`);
      const prefix = `rerun-${b.operationId}-`;
      const submissionIndex = job?.idempotencyKey?.startsWith(prefix) ? job.idempotencyKey.slice(prefix.length) : "";
      // count is bounded to 1..8: the entire suffix must be exactly one index.
      // Prefix aliases must not claim a job belonging to a longer operation id.
      if (!job || !/^[0-7]$/.test(submissionIndex)) return error("本次登记的任务未确认，状态未知", 404);
      const projection = generationTaskProjection(job);
      return NextResponse.json({ success: true, taskId: b.taskId, operationId: b.operationId, submissionIndex: Number(submissionIndex), status: projection.status, data: projection.results.map((r) => ({ url: r.url })), cost_coins: job.billingAmount / QUOTA_PER_COIN, ...(job.failureDetail ? { error: job.failureDetail } : {}) });
    }
    const id = typeof b.id === "string" ? b.id.trim() : "";
    if (b.action === "list") {
      const query = new URLSearchParams();
      for (const key of QUERY_KEYS) if (b[key] !== undefined && ["string", "number", "boolean"].includes(typeof b[key])) query.set(key, String(b[key]));
      return invoke(history.GET, `/api/history?${query}`, { method: "GET" });
    }
    if (b.action === "delete") {
      if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 200 || b.ids.some((v) => typeof v !== "string" || !v.trim())) return error("ids 必须是 1 至 200 个记录 ID");
      return invoke(history.DELETE, "/api/history", { method: "DELETE", body: { ids: b.ids } });
    }
    if (b.action === "clear") return invoke(history.DELETE, "/api/history", { method: "DELETE", body: { all: true } });
    if (b.action === "share_list") return invoke(shares.GET, "/api/share", { method: "GET" });
    if (b.action === "share_update" || b.action === "share_revoke") {
      if (typeof b.shareId !== "string") return error("缺少 shareId");
      if (b.action === "share_update" && typeof b.hidePrompt !== "boolean") return error("hidePrompt 必须是布尔值");
      return invoke(b.action === "share_update" ? shares.PATCH : shares.DELETE, "/api/share", { method: b.action === "share_update" ? "PATCH" : "DELETE", body: { shareId: b.shareId, hidePrompt: b.hidePrompt } });
    }
    if (!id) return error("缺少记录 id");
    const read = await invoke((r) => item.GET(r, { params: Promise.resolve({ id }) }), `/api/history/${encodeURIComponent(id)}`, { method: "GET" });
    let raw = read.ok ? await read.json() : null;
    if (!raw && read.status === 404) {
      // Queue-backed records are projected by /history and may not exist in the legacy index.
      let cursor: string | null = null;
      for (let page = 0; page < 6; page++) {
        const response = await invoke(history.GET, `/api/history?pageSize=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { method: "GET" });
        if (!response.ok) return response;
        const payload = await response.json();
        const found = payload.data?.entries?.find((v: { id?: string }) => v.id === id);
        if (found) { raw = { data: found }; break; }
        cursor = payload.data?.cursor ?? null;
        if (!cursor) break;
      }
    }
    if (!raw) return read;
    const entry = normalizeHistoryEntry(raw.data, "server");
    if (!entry) return error("记录内容无效", 422);
    if (b.action === "get") return NextResponse.json({ success: true, data: entry });
    if (b.action === "star") {
      if (typeof b.starred !== "boolean") return error("starred 必须是布尔值");
      return invoke((r) => item.PATCH(r, { params: Promise.resolve({ id }) }), `/api/history/${encodeURIComponent(id)}`, { method: "PATCH", body: { starred: b.starred } });
    }
    if (b.action === "save_asset") {
      const pack = assetPackPayloadFromHistoryEntry(entry);
      if (!pack) return error("记录没有可保存的内容");
      return invoke(assets.PUT, "/api/assets", { method: "PUT", body: { id: `history-${id}`, title: pack.title, items: pack.items, tags: [] } });
    }
    if (b.action === "share_create") return invoke(shares.POST, "/api/share", { method: "POST", body: { entryId: id, resultIndex: b.resultIndex, hidePrompt: b.hidePrompt } });
    if (b.action === "rerun_prepare") {
      if (!canHistoryEntryRerun(entry)) return error("该记录不支持原配方重跑；不能猜测缺失参数", 422);
      const overrides = Object.fromEntries(["prompt", "modelId", "imageSize"].filter((k) => typeof b[k] === "string").map((k) => [k, b[k]]));
      try { return NextResponse.json({ success: true, ...(await prepareLibraryHistoryRerun(entry, overrides, typeof b.count === "number" ? b.count : 1)) }); }
      catch (e) { return error(e instanceof Error ? e.message : "原配方不可重跑", 422); }
    }
    if (b.action === "lineage") {
      const entries: HistoryEntry[] = [];
      let cursor: string | null = null;
      let complete = false;
      for (let page = 0; page < 6; page++) {
        const response = await invoke(history.GET, `/api/history?pageSize=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { method: "GET" });
        if (!response.ok) return response;
        const payload = await response.json();
        entries.push(...(payload.data?.entries ?? []).flatMap((v: unknown) => { const e = normalizeHistoryEntry(v, "server"); return e ? [e] : []; }));
        cursor = payload.data?.cursor ?? null;
        if (!cursor) { complete = true; break; }
      }
      if (!complete) return error("血缘池未扫描完整，不能把未扫描来源标记为已删除", 503);
      const cardResponse = await invoke(cards.GET, "/api/character-cards", { method: "GET" });
      if (!cardResponse.ok) return cardResponse;
      const cardPayload = await cardResponse.json();
      const pool = buildLineagePool(entries, (cardPayload.data ?? cardPayload.cards ?? []) as CharacterCard[]);
      return NextResponse.json({ success: true, complete, ...buildLineageTree(entryToLineageView(entry), pool.pool, { maxDepth: Math.max(1, Math.min(12, Number(b.depth) || 4)) }) });
    }
    return error("不支持的历史操作");
  });
}
