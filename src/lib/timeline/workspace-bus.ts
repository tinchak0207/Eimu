/**
 * timeline.* / workspace.* SSE 帧的模块级总线。
 * 为什么不沿 onCanvasEvent 一路 prop 传：那条链穿过 ImagePlayground → PromptInput → AgentChatSurface 四层，
 * 时间轴只需要「会话 id + 事件」两样，照 library/client-actions 的 window 事件做法，零 prop 侵入。
 */
import type { AgentSseEvent } from "@/lib/agent/agent-chat-types"

const BUS_NAMES = new Set<string>([
  "timeline.updated", "workspace.focus", "timeline.look.request", "timeline.task.request",
  // 画布侧的「agent 改了东西」与回合边界：角标与打断保护要用，不改变 canvas.* 原有分流。
  "canvas.ops", "canvas.node.created", "canvas.node.updated", "canvas.node.deleted", "canvas.node.connected",
  "turn.done",
])

export type WorkspaceBusEvent = Extract<
  AgentSseEvent,
  {
    name:
      | "timeline.updated" | "workspace.focus" | "timeline.look.request" | "timeline.task.request"
      | "canvas.ops" | "canvas.node.created" | "canvas.node.updated" | "canvas.node.deleted" | "canvas.node.connected"
      | "turn.done"
  }
>

export type WorkspaceBusListener = (sessionId: string | null, event: WorkspaceBusEvent) => void

const listeners = new Set<WorkspaceBusListener>()

export function subscribeWorkspaceEvents(fn: WorkspaceBusListener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function publishWorkspaceEvent(sessionId: string | null | undefined, event: AgentSseEvent): void {
  if (!BUS_NAMES.has(event.name)) return
  for (const fn of [...listeners]) {
    try {
      fn(sessionId ?? null, event as WorkspaceBusEvent)
    } catch {
      /* 订阅者异常不得影响 SSE 主链 */
    }
  }
}
