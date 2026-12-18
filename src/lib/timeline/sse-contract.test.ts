import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { AGENT_EVENT_NAMES, parseAgentSseEvent } from "@/lib/agent/agent-chat-types"

const root = resolve(__dirname, "../../..")
const WORKSPACE_EVENTS = ["timeline.updated", "workspace.focus", "timeline.look.request", "timeline.task.request"] as const

// PRD §7.3：新事件三处白名单缺一就被静默丢弃（名单 / 解析分支 / 转发条件）。
test("timeline.* / workspace.* 事件：名单、解析、转发三处同时具备", () => {
  for (const name of WORKSPACE_EVENTS) assert.ok((AGENT_EVENT_NAMES as readonly string[]).includes(name), `${name} 不在 AGENT_EVENT_NAMES`)
  const conn = readFileSync(resolve(root, "src/hooks/use-agent-chat/connection.ts"), "utf8")
  assert.match(conn, /startsWith\("timeline\."\)/)
  assert.match(conn, /startsWith\("workspace\."\)/)
  assert.match(conn, /publishWorkspaceEvent/)
})

test("解析：合法帧通过、坏帧返回 null", () => {
  const ok = parseAgentSseEvent("timeline.updated", JSON.stringify({ event_id: 5, timeline_id: "tl_abc123", version: 3, actor: "agent", diff_summary: "新增 2", ops: [{ op: "add_item" }, 7] }))
  assert.equal(ok?.name, "timeline.updated")
  if (ok?.name === "timeline.updated") {
    assert.equal(ok.data.version, 3)
    assert.equal(ok.data.ops?.length, 1)
  }
  assert.equal(parseAgentSseEvent("timeline.updated", JSON.stringify({ version: 3 })), null)
  assert.equal(parseAgentSseEvent("timeline.updated", "not json"), null)
  const f = parseAgentSseEvent("workspace.focus", JSON.stringify({ surface: "timeline", timeline_id: "tl_abc123" }))
  assert.equal(f?.name, "workspace.focus")
  assert.equal(parseAgentSseEvent("workspace.focus", JSON.stringify({ surface: "somewhere" })), null)
  const l = parseAgentSseEvent("timeline.look.request", JSON.stringify({ request_id: "r1", kind: "look", args: { times: [1] } }))
  assert.equal(l?.name, "timeline.look.request")
  assert.equal(parseAgentSseEvent("timeline.task.request", JSON.stringify({ kind: "beats" })), null)
})

test("网关发射的事件名与前端名单一致（防两侧拼写漂移）", () => {
  const store = readFileSync(resolve(root, "services/gateway/timeline-v2/store.ts"), "utf8")
  const emitted = [...store.matchAll(/emit\([^,]+,\s*"([a-z.]+)"/g)].map((m) => m[1])
  assert.ok(emitted.length > 0)
  for (const n of emitted) assert.ok((AGENT_EVENT_NAMES as readonly string[]).includes(n), `网关发射 ${n} 但前端名单没有`)
})
