import type { ExpertTaskContract } from "./expert-contract";

/** Operation receipts are evidence, rather than a self-signed quality judgment. */
export const LIBRARY_MANAGER_DELIVERABLES = ["operations", "changedIds", "evidence", "unresolved"] as const;
export interface LibraryManagerDelegationInput { intent: string; materials: string[]; acceptance: string[] }
export function composeLibraryManagerDelegation(input: LibraryManagerDelegationInput): ExpertTaskContract {
  return { expertId: "library-manager", intent: input.intent, materials: [...input.materials], acceptance: [...input.acceptance] };
}
