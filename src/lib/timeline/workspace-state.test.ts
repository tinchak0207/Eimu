import { test } from "node:test"
import assert from "node:assert/strict"
import { badgeLabel, initialWorkspaceState, reduceWorkspace as r, type WorkspaceAction, type WorkspaceState } from "./workspace-state"

const run = (s: WorkspaceState, ...as: WorkspaceAction[]) => as.reduce(r, s)

test("agent 在另一侧改动：角标 +1，同一回合内多次只计一次；回合结束后可再计", () => {
  let s = initialWorkspaceState()
  s = run(s, { type: "agent-modified", side: "timeline", timelineId: "tl_1" }, { type: "agent-modified", side: "timeline", timelineId: "tl_1" })
  assert.equal(s.badge.timeline, 1)
  s = run(s, { type: "turn-end" }, { type: "agent-modified", side: "timeline", timelineId: "tl_1" })
  assert.equal(s.badge.timeline, 2)
})

test("改的是当前显示的一侧：不计角标；用户切到另一侧：角标清零", () => {
  let s = initialWorkspaceState()
  s = run(s, { type: "agent-modified", side: "canvas" })
  assert.equal(s.badge.canvas, 0)
  s = run(s, { type: "agent-modified", side: "timeline", timelineId: "tl_1" })
  assert.equal(s.badge.timeline, 1)
  s = run(s, { type: "user-switch", surface: "timeline", now: 100000 })
  assert.equal(s.surface, "timeline")
  assert.equal(s.badge.timeline, 0)
})

test("角标文字：只数字，>99 显示 99+，0 不显示", () => {
  assert.equal(badgeLabel(0), null)
  assert.equal(badgeLabel(7), "7")
  assert.equal(badgeLabel(100), "99+")
})

test("agent 切换：用户安静 >3s 立即切；刚操作过则推迟，安静后 tick 才切", () => {
  let s = initialWorkspaceState()
  s = run(s, { type: "agent-focus", surface: "timeline", timelineId: "tl_1", now: 10000 })
  assert.equal(s.surface, "timeline")
  assert.equal(s.timelineId, "tl_1")

  let t = run(initialWorkspaceState(), { type: "user-op", now: 10000 }, { type: "agent-focus", surface: "timeline", timelineId: "tl_1", now: 11000 })
  assert.equal(t.surface, "canvas")
  assert.deepEqual(t.pendingFocus, { surface: "timeline", timelineId: "tl_1" })
  t = run(t, { type: "tick", now: 12000 })
  assert.equal(t.surface, "canvas")
  t = run(t, { type: "tick", now: 13100 })
  assert.equal(t.surface, "timeline")
  assert.equal(t.pendingFocus, null)
})

test("拖拽中：agent 切换一直推迟，松手后才执行", () => {
  let s = run(initialWorkspaceState(), { type: "drag", active: true, now: 1000 }, { type: "agent-focus", surface: "timeline", now: 60000 })
  assert.equal(s.surface, "canvas")
  s = run(s, { type: "tick", now: 61000 })
  assert.equal(s.surface, "canvas")
  s = run(s, { type: "drag", active: false, now: 62000 }, { type: "tick", now: 66000 })
  assert.equal(s.surface, "timeline")
})

test("agent 切走后 1s 内用户切回：本回合 agent 不再自动切；turn-end 解除", () => {
  let s = run(initialWorkspaceState(), { type: "agent-focus", surface: "timeline", now: 100000 })
  s = run(s, { type: "user-switch", surface: "canvas", now: 100600 })
  assert.equal(s.surface, "canvas")
  assert.equal(s.agentFocusBlocked, true)
  s = run(s, { type: "agent-focus", surface: "timeline", now: 120000 })
  assert.equal(s.surface, "canvas")
  s = run(s, { type: "turn-end" }, { type: "agent-focus", surface: "timeline", now: 130000 })
  assert.equal(s.surface, "timeline")
})

test("用户 1s 之后才切回：不算抢回，agent 之后仍可切", () => {
  let s = run(initialWorkspaceState(), { type: "agent-focus", surface: "timeline", now: 100000 }, { type: "user-switch", surface: "canvas", now: 105000 })
  assert.equal(s.agentFocusBlocked, false)
  s = run(s, { type: "agent-focus", surface: "timeline", now: 120000 })
  assert.equal(s.surface, "timeline")
})

test("多时间线：非当前时间线被改 → 该时间线角标；切到它清零", () => {
  let s = run(initialWorkspaceState(), { type: "user-select-timeline", timelineId: "tl_a", now: 1000 })
  s = run(s, { type: "agent-modified", side: "timeline", timelineId: "tl_b" })
  assert.equal(s.timelineBadge.tl_b, 1)
  assert.equal(s.badge.timeline, 0)
  s = run(s, { type: "user-select-timeline", timelineId: "tl_b", now: 9000 })
  assert.equal(s.timelineBadge.tl_b, undefined)
})
