// 2026-12-01 首字优化：首回合连续性索引只读近期少量会话，不整包解析该账号全部历史。
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"

const dbPath = join(mkdtempSync(join(tmpdir(), "continuity-q-")), "sessions.db")
process.env.SESSIONS_DB_PATH = dbPath
const persistence = await import("./persistence")
persistence.initPersistence()

const raw = new Database(dbPath)
const now = Date.now()
const ins = (id: string, key: string, ageH: number, data: unknown) =>
  raw.query("INSERT INTO sessions (id, owner_key, opencode_session_id, created_at, updated_at, data) VALUES (?,?,?,?,?,?)")
    .run(id, key, `oc-${id}`, now - ageH * 3600_000, now - ageH * 3600_000, JSON.stringify(data))

describe("listContinuityRows", () => {
  test("只返回窗口内、同账号、按新到旧、受 limit 限制；只带 title/workflowSnapshot", () => {
    ins("a-old", "k1", 100, { title: "太旧", huge: "x".repeat(1000) })
    ins("a-new", "k1", 1, { title: "新的", workflowSnapshot: { nodeStatus: {}, nodeContent: {}, graph: { nodes: [] } }, huge: "y".repeat(1000) })
    ins("a-mid", "k1", 10, { title: "中间" })
    ins("b-new", "k2", 1, { title: "别人的" })
    const rows = persistence.listContinuityRows("k1", now - 72 * 3600_000, 20)
    expect(rows.map((r) => r.sessionId)).toEqual(["a-new", "a-mid"])
    expect(rows[0]!.data.title).toBe("新的")
    expect(rows[0]!.data.workflowSnapshot).toBeDefined()
    expect((rows[0]!.data as Record<string, unknown>).huge).toBeUndefined()
    expect(persistence.listContinuityRows("k1", now - 72 * 3600_000, 1)).toHaveLength(1)
  })
  test("坏 JSON / 无快照 fail-open", () => {
    raw.query("INSERT INTO sessions (id, owner_key, opencode_session_id, created_at, updated_at, data) VALUES (?,?,?,?,?,?)")
      .run("c-1", "k3", "oc-c1", now, now, JSON.stringify({ title: null }))
    const rows = persistence.listContinuityRows("k3", 0, 5)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.data.workflowSnapshot).toBeUndefined()
  })
})

describe("listSessionDirectoryRows", () => {
  test("目录只带 4 个字段、同账号、新到旧；数值/标题与整包解析一致", () => {
    ins("d-1", "k9", 5, { title: "T1", eventCounter: 7, lastTurnActiveAt: 123, lastActivityAt: 456, big: "z".repeat(5000) })
    ins("d-2", "k9", 1, { eventCounter: 0 })
    const rows = persistence.listSessionDirectoryRows("k9")
    expect(rows.map((r) => r.sessionId)).toEqual(["d-2", "d-1"])
    const d1 = rows[1]!
    expect(d1.data.title).toBe("T1")
    expect(d1.data.eventCounter).toBe(7)
    expect(d1.data.lastTurnActiveAt).toBe(123)
    expect(d1.data.lastActivityAt).toBe(456)
    expect((d1.data as Record<string, unknown>).big).toBeUndefined()
    expect(rows[0]!.data.title).toBeUndefined()
  })
})
