import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

let dir = ""
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tlmedia-"))
  process.env.WORKSPACE_DIR = dir
  process.env.EIMU_HARNESS_ROOT = dir
  mkdirSync(path.join(dir, "uploads", "sess1"), { recursive: true })
  writeFileSync(path.join(dir, "uploads", "sess1", "clip.mp4"), Buffer.from("0123456789"))
})
after(() => rmSync(dir, { recursive: true, force: true }))

test("parseRange：起止/开放尾/后缀/越界/非法", async () => {
  const { parseRange } = await import("./media.ts")
  assert.deepEqual(parseRange("bytes=2-5", 10), { start: 2, end: 5 })
  assert.deepEqual(parseRange("bytes=7-", 10), { start: 7, end: 9 })
  assert.deepEqual(parseRange("bytes=-3", 10), { start: 7, end: 9 })
  assert.deepEqual(parseRange("bytes=0-99", 10), { start: 0, end: 9 })
  assert.equal(parseRange("bytes=10-", 10), "unsatisfiable")
  assert.equal(parseRange("bytes=5-2", 10), "unsatisfiable")
  assert.equal(parseRange("bytes=0-1,4-5", 10), null)
  assert.equal(parseRange(null, 10), null)
})

test("isPublicHttpsUrl：只放公网 https", async () => {
  const { isPublicHttpsUrl } = await import("./media.ts")
  assert.ok(isPublicHttpsUrl("https://cdn.example.com/a.mp4"))
  for (const bad of ["http://cdn.example.com/a.mp4", "https://127.0.0.1/a", "https://10.1.2.3/a", "https://192.168.1.1/a", "https://169.254.169.254/x", "https://localhost/a", "https://u:p@cdn.example.com/a", "https://[::1]/a", "file:///etc/passwd", "nope"]) {
    assert.equal(isPublicHttpsUrl(bad), null, bad)
  }
})

test("素材直读：票按所有者、素材须在其时间线素材表内、Range 206、越权/坏票/穿越一律 404", async () => {
  const { createTimeline, applyTimelineOps, ownerHash } = await import("./store.ts")
  const { issueMediaTicket, handleTimelineMedia } = await import("./media.ts")
  const A = ownerHash("sk-a")
  const B = ownerHash("sk-b")
  const doc = await createTimeline(A, { project_id: "p" })
  await applyTimelineOps(A, doc.id, { base_version: 1, ops: [
    { op: "add_asset", asset: { id: "up1", kind: "video", source: { type: "upload", path: "uploads/sess1/clip.mp4" } } },
    { op: "add_asset", asset: { id: "evil", kind: "video", source: { type: "upload", path: "uploads/../../etc/passwd" } } },
    { op: "add_asset", asset: { id: "lib1", kind: "video", source: { type: "library", library_id: "x" } } },
  ] }, { actor: "agent" })
  const get = async (owner: string | null, id: string, asset: string, range?: string) => {
    const t = owner ? issueMediaTicket(owner) : "mt_bad"
    const u = new URL(`http://gw/agent/v1/timeline-media/${id}/${asset}?t=${t}`)
    return handleTimelineMedia(new Request(u, { headers: range ? { range } : {} }), u.pathname, u)
  }
  const ok = await get(A, doc.id, "up1")
  assert.equal(ok.status, 200)
  assert.equal(await ok.text(), "0123456789")
  const part = await get(A, doc.id, "up1", "bytes=2-4")
  assert.equal(part.status, 206)
  assert.equal(part.headers.get("content-range"), "bytes 2-4/10")
  assert.equal(await part.text(), "234")
  assert.equal((await get(A, doc.id, "up1", "bytes=50-")).status, 416)
  assert.equal((await get(B, doc.id, "up1")).status, 404, "别的所有者的票读不到")
  assert.equal((await get(null, doc.id, "up1")).status, 404, "坏票")
  assert.equal((await get(A, doc.id, "evil")).status, 404, "路径穿越")
  assert.equal((await get(A, doc.id, "lib1")).status, 404, "library 暂不可解析，如实 404")
  assert.equal((await get(A, doc.id, "nope")).status, 404)
  assert.equal((await get(A, "tl_zzzzzzzzzz", "up1")).status, 404)
})
