"use client";

// 资料库里点开一件成品＝进「赏阅」：全屏看、左右滑切换当前列表里的上一件／下一件、
// 标记后「发给助理」预填输入框。原来的「详情页」（星标／溯源／删除）降为赏阅里的「详情」动作。
// 赏阅 Provider 缺席、或这条记录没有可看的成果时，退回原来的详情页。
import { useCallback } from "react";
import { useViewer } from "@/components/viewer/ViewerHost";
import { refFromHistoryEntry } from "@/lib/library/asset-ref";
import { closeLibrary, getLibraryBridge } from "@/lib/library/library-store";
import type { HistoryEntry } from "@/lib/media/history-types";
import { viewAssetFromHistoryEntry } from "@/lib/viewer/from-items";
import type { ViewAsset } from "@/lib/viewer/types";
import { bringIntoChat } from "./library-actions";

export function useEntryViewer(entries: readonly HistoryEntry[], openDetail: (entry: HistoryEntry) => void) {
  const viewer = useViewer();
  return useCallback(
    (entry: HistoryEntry) => {
      if (!viewer.available) return openDetail(entry);
      const pairs = entries.flatMap((e) => {
        const asset = viewAssetFromHistoryEntry(e);
        return asset ? [{ e, asset }] : [];
      });
      const index = pairs.findIndex((p) => p.e.id === entry.id);
      if (index < 0) return openDetail(entry);
      const entryOf = (asset: ViewAsset): HistoryEntry | undefined =>
        pairs.find((p) => p.asset.id === asset.id || asset.id.startsWith(`${p.e.id}#`))?.e;
      viewer.open(
        pairs.map((p) => p.asset),
        {
          index,
          actions: {
            onSendFeedback: (text) => {
              getLibraryBridge()?.prefillDraft(text);
              viewer.close();
              closeLibrary();
            },
          },
          extraActions: [
            {
              id: "bring",
              label: "带入对话",
              onClick: (asset) => {
                const e = entryOf(asset);
                if (!e) return;
                viewer.close();
                bringIntoChat(refFromHistoryEntry(e));
              },
            },
            {
              id: "detail",
              label: "详情",
              onClick: (asset) => {
                const e = entryOf(asset);
                if (!e) return;
                viewer.close();
                openDetail(e);
              },
            },
          ],
        },
      );
    },
    [viewer, entries, openDetail],
  );
}
