import { buildHistoryRerunPlan, canHistoryEntryRerun, historyRerunCoinsPerImage } from "@/lib/media/history-rerun";
import type { HistoryEntry } from "@/lib/media/history-types";
import type { HistoryRerunOverrides } from "@/lib/media/history-rerun";
import { syncModelPricing } from "@/lib/billing/pricing-runtime";
import { generationModel } from "@/lib/generation-core/generation-model-catalog";

export async function prepareLibraryHistoryRerun(entry: HistoryEntry, overrides: HistoryRerunOverrides, count: number) {
  if (!canHistoryEntryRerun(entry) || !Number.isInteger(count) || count < 1 || count > 8) throw new Error("原配方不完整或数量超出1至8组");
  const plan = buildHistoryRerunPlan(entry, overrides);
  if (!generationModel(plan.modelId)) throw new Error("原模型不在当前生成目录内");
  await syncModelPricing();
  const unitCoins = historyRerunCoinsPerImage(plan);
  if (!Number.isFinite(unitCoins) || unitCoins < 0) throw new Error("无法核实重跑价格");
  return { sourceId: entry.id, plan, count, unitCoins, totalCoins: unitCoins * count, submitted: false as const };
}
