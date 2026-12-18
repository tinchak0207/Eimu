"use client";

// 详情页统一动作条：一个主动作（带入当前对话）＋ 一个次动作（以此开新对话）＋ 图标钮（星标/下载/血缘）。
import { Download, GitBranch, MessageSquarePlus, Plus, Star } from "lucide-react";
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { bringIntoChat, startNewChatWith } from "./library-actions";
import { BTN_PRIMARY_LG, BTN_SOFT_LG, LibIconButton } from "./library-kit";

export function DetailActions({
  contextRef,
  starred,
  onToggleStar,
  onDownload,
  onLineage,
}: {
  contextRef: AgentAssetRefPayload;
  starred?: boolean;
  onToggleStar?: () => void;
  onDownload?: () => void;
  onLineage?: () => void;
}) {
  return (
    <div className="space-y-2">
      <button type="button" className={BTN_PRIMARY_LG} onClick={() => bringIntoChat(contextRef)}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        带入当前对话
      </button>
      <div className="flex gap-2">
        <button type="button" className={BTN_SOFT_LG} onClick={() => void startNewChatWith(contextRef)}>
          <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
          以此开新对话
        </button>
        {onToggleStar ? (
          <LibIconButton label={starred ? "移出资产" : "星标入资产"} active={Boolean(starred)} onClick={onToggleStar}>
            <Star className={starred ? "h-5 w-5 fill-current" : "h-5 w-5"} aria-hidden="true" />
          </LibIconButton>
        ) : null}
        {onDownload ? (
          <LibIconButton label="下载原文件" onClick={onDownload}>
            <Download className="h-5 w-5" aria-hidden="true" />
          </LibIconButton>
        ) : null}
        {onLineage ? (
          <LibIconButton label="来源与血缘" onClick={onLineage}>
            <GitBranch className="h-5 w-5" aria-hidden="true" />
          </LibIconButton>
        ) : null}
      </div>
    </div>
  );
}
