import type { ExpertTaskContract } from "./expert-contract";

/** 交付以队列条目与实际看过的证据为准，不收自签质量判断。 */
export const GROWTH_DELIVERABLES = ["candidates", "evidence", "next", "unresolved"] as const;
export interface GrowthDelegationInput { intent: string; materials: string[]; acceptance: string[] }
export function composeGrowthDelegation(input: GrowthDelegationInput): ExpertTaskContract {
  return { expertId: "growth", intent: input.intent, materials: [...input.materials], acceptance: [...input.acceptance] };
}
