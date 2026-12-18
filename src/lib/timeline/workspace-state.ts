/**
 * 工作面（画布/时间轴）切换状态机：纯 reducer，时间由调用方注入，便于单测。
 * 规则出处：PRD 3.1~3.5。
 *  - 二选一，不分屏。
 *  - agent 切换＝明确动作，但受「不打断保护」：用户 3 秒内刚操作过 / 正在拖拽 → 推迟到操作结束；
 *    agent 切走后 1 秒内用户手动切回 → 视为用户意志，本回合内 agent 不再自动切换。
 *  - 另一侧（当前没显示的一侧）每个回合最多累加 1 次角标；用户切到那一侧时清零；人自己的修改不计。
 */
export type Surface = "canvas" | "timeline"

export const USER_OP_QUIET_MS = 3000
export const MANUAL_BACK_WINDOW_MS = 1000

export interface WorkspaceState {
  surface: Surface
  /** 当前显示的时间线 id（时间轴工作面的对象） */
  timelineId: string | null
  badge: Record<Surface, number>
  /** 本回合内已对该侧计过一次角标 */
  batchOpen: Record<Surface, boolean>
  /** 各时间线的角标（标题下拉用；当前显示的不计） */
  timelineBadge: Record<string, number>
  timelineBatchOpen: Record<string, boolean>
  pendingFocus: { surface: Surface; timelineId?: string } | null
  dragging: boolean
  lastUserOpAt: number
  lastAgentSwitchAt: number
  /** 用户在 agent 切走后 1 秒内切回 → 本回合 agent 不再自动切换 */
  agentFocusBlocked: boolean
}

export type WorkspaceAction =
  | { type: "user-switch"; surface: Surface; now: number }
  | { type: "user-select-timeline"; timelineId: string; now: number }
  | { type: "user-op"; now: number }
  | { type: "drag"; active: boolean; now: number }
  | { type: "agent-focus"; surface: Surface; timelineId?: string; now: number }
  | { type: "agent-modified"; side: Surface; timelineId?: string }
  | { type: "turn-end" }
  | { type: "tick"; now: number }

export function initialWorkspaceState(): WorkspaceState {
  return {
    surface: "canvas",
    timelineId: null,
    badge: { canvas: 0, timeline: 0 },
    batchOpen: { canvas: false, timeline: false },
    timelineBadge: {},
    timelineBatchOpen: {},
    pendingFocus: null,
    dragging: false,
    lastUserOpAt: -Infinity,
    lastAgentSwitchAt: -Infinity,
    agentFocusBlocked: false,
  }
}

function applyFocus(s: WorkspaceState, surface: Surface, timelineId: string | undefined, now: number, byAgent: boolean): WorkspaceState {
  const nextTl = timelineId ?? s.timelineId
  const timelineBadge = { ...s.timelineBadge }
  if (surface === "timeline" && nextTl) delete timelineBadge[nextTl]
  return {
    ...s,
    surface,
    timelineId: nextTl,
    badge: { ...s.badge, [surface]: 0 },
    batchOpen: { ...s.batchOpen, [surface]: false },
    timelineBadge,
    pendingFocus: null,
    lastAgentSwitchAt: byAgent ? now : s.lastAgentSwitchAt,
  }
}

export function reduceWorkspace(s: WorkspaceState, a: WorkspaceAction): WorkspaceState {
  switch (a.type) {
    case "user-switch": {
      // 用户在 agent 切走后 1 秒内切回 → 视为用户意志
      const backInstantly = a.now - s.lastAgentSwitchAt <= MANUAL_BACK_WINDOW_MS && a.surface !== s.surface
      const next = applyFocus(s, a.surface, undefined, a.now, false)
      return { ...next, lastUserOpAt: a.now, agentFocusBlocked: s.agentFocusBlocked || backInstantly }
    }
    case "user-select-timeline": {
      const next = applyFocus(s, "timeline", a.timelineId, a.now, false)
      return { ...next, timelineId: a.timelineId, lastUserOpAt: a.now }
    }
    case "user-op":
      return { ...s, lastUserOpAt: a.now }
    case "drag":
      return { ...s, dragging: a.active, lastUserOpAt: a.now }
    case "agent-focus": {
      if (s.agentFocusBlocked) return s
      const quiet = !s.dragging && a.now - s.lastUserOpAt > USER_OP_QUIET_MS
      if (!quiet) return { ...s, pendingFocus: { surface: a.surface, timelineId: a.timelineId } }
      return applyFocus(s, a.surface, a.timelineId, a.now, true)
    }
    case "agent-modified": {
      // 改的是当前正在显示的一侧 → 用户看得见，不计角标
      if (a.side === s.surface) {
        if (a.side === "timeline" && a.timelineId && a.timelineId !== s.timelineId && !s.timelineBatchOpen[a.timelineId]) {
          return {
            ...s,
            timelineBadge: { ...s.timelineBadge, [a.timelineId]: (s.timelineBadge[a.timelineId] ?? 0) + 1 },
            timelineBatchOpen: { ...s.timelineBatchOpen, [a.timelineId]: true },
          }
        }
        return s
      }
      if (s.batchOpen[a.side]) return s
      const timelineBadge = { ...s.timelineBadge }
      const timelineBatchOpen = { ...s.timelineBatchOpen }
      if (a.side === "timeline" && a.timelineId && !timelineBatchOpen[a.timelineId]) {
        timelineBadge[a.timelineId] = (timelineBadge[a.timelineId] ?? 0) + 1
        timelineBatchOpen[a.timelineId] = true
      }
      return {
        ...s,
        badge: { ...s.badge, [a.side]: Math.min(999, s.badge[a.side] + 1) },
        batchOpen: { ...s.batchOpen, [a.side]: true },
        timelineBadge,
        timelineBatchOpen,
      }
    }
    case "turn-end":
      return { ...s, batchOpen: { canvas: false, timeline: false }, timelineBatchOpen: {}, agentFocusBlocked: false }
    case "tick": {
      if (!s.pendingFocus || s.dragging || a.now - s.lastUserOpAt <= USER_OP_QUIET_MS) return s
      if (s.agentFocusBlocked) return { ...s, pendingFocus: null }
      return applyFocus(s, s.pendingFocus.surface, s.pendingFocus.timelineId, a.now, true)
    }
  }
}

export function badgeLabel(n: number): string | null {
  if (n <= 0) return null
  return n > 99 ? "99+" : String(n)
}
