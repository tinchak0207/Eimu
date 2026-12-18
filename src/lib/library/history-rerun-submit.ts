import type { HistoryRerunPlan } from "@/lib/media/history-rerun";
import { newGenerationTraceId, GENERATION_TRACE_ID_HEADER } from "@/lib/generation-core/generation-request-headers";

export interface HistoryRerunReceipt { index: number; taskId?: string; status: "accepted" | "rejected" | "unknown"; error?: string; code?: string }
/** Same durable job API as RerunDialog; a network interruption is not proof of non-submission. */
export async function submitLibraryHistoryReruns(input: { plan: HistoryRerunPlan; count: number; operationId: string; headers: Record<string, string>; stillAuthorized: () => boolean; onReceipt?: (receipts: HistoryRerunReceipt[]) => void }) {
  const receipts: HistoryRerunReceipt[] = [];
  for (let index = 0; index < input.count; index++) {
    if (!input.stillAuthorized()) { receipts.push({ index, status: "rejected", error: "账号或操作已切换" }); break; }
    const { plan } = input;
    try {
      const response = await fetch("/api/generation-jobs", {
        method: "POST", headers: { ...input.headers, "Content-Type": "application/json", "Idempotency-Key": `rerun-${input.operationId}-${index}`, [GENERATION_TRACE_ID_HEADER]: newGenerationTraceId() },
        body: JSON.stringify({ prompt: plan.prompt, modelId: plan.modelId, qualityMode: plan.qualityMode, aspectRatio: plan.aspectRatio, outputResolution: plan.outputResolution, ...(plan.workflow ? { workflow: plan.workflow } : {}), ...(plan.retryOfTaskId ? { retryOfTaskId: plan.retryOfTaskId } : {}) }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) {
        receipts.push({ index, status: response.status >= 500 ? "unknown" : "rejected", error: payload?.error ?? "生成任务未确认接受", code: payload?.code });
        input.onReceipt?.([...receipts]); break;
      }
      const taskId = payload.data?.id ?? payload.data?.taskId ?? payload.data?.task_id;
      if (typeof taskId !== "string") { receipts.push({ index, status: "unknown", error: "接口接受但未提供任务ID" }); input.onReceipt?.([...receipts]); break; }
      receipts.push({ index, taskId, status: "accepted" });
      input.onReceipt?.([...receipts]);
    } catch { receipts.push({ index, status: "unknown", error: "连接中断，提交结果未知；按原operation查询，不盲重投" }); input.onReceipt?.([...receipts]); break; }
  }
  return receipts;
}
