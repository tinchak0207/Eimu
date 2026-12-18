"use client";

// 资料库 ↔ 当前挂载画布的「在用状态」桥。
// 原画布顶栏的「角色卡（锁定）」「项目资产（打标签）」「作品（制作进度）」三颗钮并进资料库后，
// 它们依赖的都是活画布里的状态与处理函数；画布挂载时在此登记，资料库用 useLiveCanvas() 读取。
// 画布卸载或未挂载＝null，资料库里对应入口就不显示（不假装可用）。
import { useSyncExternalStore, type ReactNode } from "react";

export interface LiveCanvas {
  projectId: string | null;
  /** 当前锁定到本画布的实体卡 id。 */
  activeCardIds: readonly string[];
  toggleCard: (cardId: string) => void;
  /** 作品／剧集制作进度（画布里的 CreationFlowPanel，内嵌形态）。 */
  renderCreationFlow: () => ReactNode;
  /** 项目资产标签与归属（画布里的 ProjectAssetLibraryPanel，内嵌形态）。 */
  renderProjectAssets: () => ReactNode;
}

let live: LiveCanvas | null = null;
const listeners = new Set<() => void>();

export function registerLiveCanvas(next: LiveCanvas | null): void {
  live = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useLiveCanvas(): LiveCanvas | null {
  return useSyncExternalStore(subscribe, () => live, () => null);
}
