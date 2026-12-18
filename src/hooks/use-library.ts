"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { announceLibraryReady, captureLibraryReadiness } from "@/lib/library/client-actions";
import { useAuth } from "@/hooks/use-auth";
import {
  getLibraryServerState,
  getLibraryState,
  setLibraryOwner,
  subscribeLibrary,
  type LibraryState,
} from "@/lib/library/library-store";

export function useLibraryState(): LibraryState {
  return useSyncExternalStore(subscribeLibrary, getLibraryState, getLibraryServerState);
}

/** Token is captured before this mounted view starts its requests, never on their completion. */
export function useLibraryViewReady(action: "open_assets" | "open_conversations" | "open_history", tab: "asset" | "chat" | "history", ready: boolean): void {
  const [token] = useState(() => captureLibraryReadiness(action));
  const lib = useLibraryState();
  useEffect(() => {
    const current = getLibraryState();
    if (!ready || !token.operationId || token.ownerId !== current.ownerId || !current.available || current.activeTab !== tab) return;
    announceLibraryReady(action, { ...token, tab, dataLoaded: true });
  }, [action, tab, ready, token, lib.ownerId, lib.activeTab, lib.available]);
}

/** 全站只需挂一次：把已验证账号 id 同步进资料库 store（切号即清空）。 */
export function useLibraryOwnerSync(): void {
  const { user, isLoggedIn, isLoading } = useAuth();
  const id = isLoggedIn ? (user?.id ?? null) : null;
  useEffect(() => {
    if (isLoading) return;
    setLibraryOwner(id);
  }, [isLoading, id]);
}

/** 已挂入的 ref 里某前缀（history:/character:/session:…）的 refId 集合，供面板标「已选」。 */
export function useLibraryRefIds(prefix: string): Set<string> {
  const { refs } = useLibraryState();
  return useMemo(() => new Set(refs.filter((r) => r.refId.startsWith(prefix)).map((r) => r.refId)), [refs, prefix]);
}
