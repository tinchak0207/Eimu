#!/usr/bin/env node
// 真人对话 e2e。语料只来自 tools/qa/human-conversation-corpus.json，每条都有生产会话来源。
// 驱动方式与人一样：建会话、先接 SSE、发原话、把这一回合听到安静为止。
// 一轮里会有多次 turn.done（每步助手消息各一次）。以第一次为准就会在确认卡和成片之前离场。
// 断言看 SSE 帧、会话席位、工程图 brief 原文、生成回执。不看模型自写的「测试通过」。
// 单元测试绿灯、workflow_write 覆盖率、自签 QC、模型编出来的句子，都不能代替本脚本。
//
// 用法：node tools/qa/human-conversation-e2e.mjs [--only=id,id] [--no-spend]
// 密钥从仓库根 .local/state/secrets/.env.biz-key 读，不打印。证据写到 /tmp/human-e2e-<时间>/。

import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..")
const CORPUS_PATH = path.join(ROOT, "tools/qa/human-conversation-corpus.json")
const BASE = process.env.EIMU_AGENT_BASE || "https://store.tinchak0207.xyz/agent/v1"
const SSH_KEY = process.env.GW_SSH_KEY || "/home/lenovo/.ssh/new.pem"
const SSH_TARGET = process.env.GW_SSH_TARGET || "ubuntu@43.172.85.76"
const SSH_PORT = process.env.GW_SSH_PORT || "22443"
const TURN_MS = Number(process.env.HUMAN_E2E_TURN_MS || 18 * 60 * 1000)
const QUIET_MS = Number(process.env.HUMAN_E2E_QUIET_MS || 25 * 1000)
const ONLY = new Set((process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean))
const NO_SPEND = process.argv.includes("--no-spend")

function loadKey() {
  const raw = fs.readFileSync(process.env.HUMAN_E2E_KEY_FILE || path.join(ROOT, ".local/state/secrets/.env.biz-key"), "utf8")
  const key = raw.match(/sk-biz-[A-Za-z0-9_-]+/)?.[0]
  if (!key) throw new Error("找不到 sk-biz key")
  return key
}

const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, "utf8"))
for (const scene of corpus.scenes) {
  const currentRequest = scene.source?.kind === "current_user_request" && scene.source.session === null
    && typeof scene.source.original === "string" && scene.source.original.length >= 8
    && Array.isArray(scene.turns) && scene.turns[0]?.startsWith(scene.source.original)
  if (!currentRequest && (!scene.source?.session || !scene.source.session.startsWith("ses_"))) {
    throw new Error(`${scene.id} 没有生产会话来源，拒绝当语料`)
  }
  if (!Array.isArray(scene.turns) || scene.turns.some((t) => typeof t !== "string" || t.length < 8)) {
    throw new Error(`${scene.id} 的原话不完整`)
  }
}

const KEY = loadKey()
const AUTH = { authorization: `Bearer ${KEY}` }
const OUT = `/tmp/human-e2e-${new Date().toISOString().replace(/[:.]/g, "-")}`
process.umask(0o077)
fs.mkdirSync(OUT, { recursive: true, mode: 0o700 })
const archive = (file, content) => fs.writeFileSync(file, String(content).split(KEY).join("[REDACTED_BIZ_KEY]"), { mode: 0o600 })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function parseFrame(raw) {
  const ev = raw.match(/^event:\s*(.+)$/m)?.[1] || ""
  const data = raw.match(/^data:\s*(.*)$/m)?.[1] || ""
  let obj = null
  try { obj = data ? JSON.parse(data) : null } catch { obj = null }
  return { ev, obj, data }
}

// 2026-11-03：长连接（10+ 分钟的改稿轮）会被 Cloudflare/网关空闲断开，旧版断了就静默
// 停收，后续轮次全判 FAIL。改为断线自动重连：每次重领 ticket，带 last_event_id 让网关
// 从 replayBuffer 补发漏掉的帧。退避 1s→2s→…≤15s。
// 2026-11-04 H08 加固（只动夹具，网关零改动）：
// ① 网关不发 SSE 心跳（Bun idleTimeout 255s、undici bodyTimeout 300s），半开连接会静默挂
//    5 分钟——每条连接加空闲看门狗 SSE_IDLE_MS，无字节即主动断开重连（Last-Event-ID 续读，零丢帧）；
//    领 ticket 加超时，不再无界挂起。
// ② 404/401/403/410 与 session.closed 是终局，不再每 15s 空转重连到场景超时；记 fatal 让回合立即收手。
// ③ 去重改按「单连接内 id 单调」：网关续读只补 id>last_event_id 的帧，所以重连后首帧 id≤last
//    只可能是网关重启 eventCounter 回退（落盘防抖 3s），旧版 seen 集合会把这些新帧当重复吞掉。
// ④ 记下每段断线区间，回合循环的「安静」扣掉断线时长：断线不是安静，避免把断线误判成回合结束；
//    看门狗的秒级重连也不会把安静计时清零（否则 QUIET_MS 永远到不了）。
// ⑤ 连续失败 SSE_MAX_FAILS 次判 fatal（有界）；stop() 能打断退避等待。
// ⑦ 首连带 last_event_id=0 并等到连上再返回：旧版固定睡 800ms，ticket 慢时首批帧（确认卡/ack）直接丢。
// ⑥ 每次接入网关先发的 `event: connected`（无 id，传输层帧）不再进 frames：旧版每重连一次就多一帧，
//    回合循环把它当「有新动静」，重连风暴会把安静计时与 5 分钟无动静兜底一起顶掉。
const SSE_IDLE_MS = Number(process.env.HUMAN_E2E_SSE_IDLE_MS || 90 * 1000)
const SSE_TICKET_MS = Number(process.env.HUMAN_E2E_SSE_TICKET_MS || 15 * 1000)
const SSE_MAX_FAILS = Number(process.env.HUMAN_E2E_SSE_MAX_FAILS || 40)
const SSE_FATAL_STATUS = new Set([401, 403, 404, 410])

async function attach(sid) {
  const frames = []
  const ac = new AbortController()
  let lastId = 0 // 新建会话首连也带 last_event_id=0：ticket 慢于 800ms 时，发消息后到连上前的帧由网关补发
  let reconnects = 0
  let regressions = 0
  let fatal = null
  let connected = false
  const outages = [{ s: Date.now(), e: null }] // 断线区间；首连之前也算断线
  let wake = null
  const once = async () => {
    const tr = await fetch(`${BASE}/sessions/${sid}/sse-ticket`, {
      method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}",
      signal: AbortSignal.any([ac.signal, AbortSignal.timeout(SSE_TICKET_MS)]),
    })
    if (SSE_FATAL_STATUS.has(tr.status)) { fatal = `sse-ticket http=${tr.status}`; return false }
    const ticket = await tr.json().catch(() => ({}))
    if (!tr.ok || !ticket.ticket) throw new Error(`sse-ticket http=${tr.status}`)
    const q = `ticket=${encodeURIComponent(ticket.ticket)}&last_event_id=${lastId}`
    const headers = { accept: "text/event-stream", "last-event-id": String(lastId) }
    const conn = new AbortController()
    const onAbort = () => conn.abort()
    ac.signal.addEventListener("abort", onAbort, { once: true })
    let idle = setTimeout(() => conn.abort(), SSE_TICKET_MS)
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => conn.abort(), SSE_IDLE_MS) }
    try {
      const res = await fetch(`${BASE}/sessions/${sid}/events?${q}`, { signal: conn.signal, headers })
      if (SSE_FATAL_STATUS.has(res.status)) { fatal = `sse http=${res.status}`; return false }
      if (!res.ok || !res.body) throw new Error(`sse http=${res.status}`)
      connected = true
      outages[outages.length - 1].e = Date.now()
      kick()
      const rd = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ""
      let connLast = null
      while (true) {
        const { done, value } = await rd.read()
        if (done) break
        kick()
        buf += dec.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const idm = raw.match(/^id:\s*(\d+)$/m)?.[1]
          if (idm != null) {
            const id = Number(idm)
            if (connLast != null && id <= connLast) continue
            if (connLast == null && id <= lastId) {
              regressions += 1
              console.log(`  [sse] 网关 event id 回退（${lastId}→${id}，多半是重启丢了防抖落盘），按新帧收`)
            }
            connLast = id
            lastId = id
          }
          const ev = raw.match(/^event:\s*(.+)$/m)?.[1]
          if (ev && ev !== "ping" && ev !== "connected") frames.push({ raw, handled: false })
          if (ev === "session.closed") fatal = "session.closed"
        }
      }
      return true
    } finally {
      if (connected) outages.push({ s: Date.now(), e: null })
      connected = false
      clearTimeout(idle)
      ac.signal.removeEventListener("abort", onAbort)
    }
  }
  const pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r() } })
  const readerDone = (async () => {
    let backoff = 1000
    let fails = 0
    while (!ac.signal.aborted && !fatal) {
      const t0 = Date.now()
      let err = null
      let up = false
      try { up = await once() } catch (e) { err = e }
      if (ac.signal.aborted || fatal) break
      if (up) backoff = 1000 // 连上过（含看门狗主动断开）就从 1s 重来，不让退避越滚越长
      if (Date.now() - t0 > 30_000) { backoff = 1000; fails = 0 }
      fails += 1
      if (fails >= SSE_MAX_FAILS) { fatal = `连续 ${fails} 次重连失败：${err?.message || "连接被关"}`; break }
      reconnects += 1
      console.log(`  [sse] 断线（${err?.message || "连接被关"}），${backoff}ms 后重连（第 ${reconnects} 次，last_event_id=${lastId}）`)
      await pause(backoff)
      backoff = Math.min(backoff * 2, 15_000)
    }
    if (fatal) console.log(`  [sse] 不再重连：${fatal}`)
  })()
  // 等首连真正建立（上限 SSE_TICKET_MS），不再固定睡 800ms 就开始发消息。
  for (const t0 = Date.now(); !connected && !fatal && Date.now() - t0 < SSE_TICKET_MS;) await sleep(100)
  return {
    frames,
    get reconnects() { return reconnects },
    get regressions() { return regressions },
    get fatal() { return fatal },
    get connected() { return connected },
    // t 以来累计断线毫秒数
    downSince(t) {
      const now = Date.now()
      return outages.reduce((sum, o) => sum + Math.max(0, (o.e ?? now) - Math.max(o.s, t)), 0)
    },
    status() { return { reconnects, regressions, fatal, lastId } },
    stop() { ac.abort(); wake?.(); return readerDone },
  }
}

// 自上次新帧起「连着线却没动静」的毫秒数：扣掉其间断线时长；断线中恒为 0（断线不是「安静」）。
function quietMs(sse, lastNew) {
  return sse.connected ? Date.now() - lastNew - sse.downSince(lastNew) : 0
}

// 夹具侧 SSE 故障注记：让「没结束」类失败能和产品失败区分开。
function sseNote(sse) {
  return sse.fatal ? `（夹具 SSE 已终止：${sse.fatal}；重连 ${sse.reconnects} 次——先查连接，别当产品结论）` : ""
}

async function createSession(title) {
  // 本机出口偶发抖动（连接超时/fetch failed）：建会话是幂等前的第一步，重试几次再认输。
  let res
  for (let i = 0; ; i++) {
    try {
      res = await fetch(`${BASE}/sessions`, {
        method: "POST",
        headers: { ...AUTH, "content-type": "application/json" },
        body: JSON.stringify({ title }),
        signal: AbortSignal.timeout(20000),
      })
      break
    } catch (e) {
      if (i >= 8) throw e
      await sleep(3000)
    }
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.session_id) throw new Error(`建会话失败 http=${res.status}`)
  return body.session_id
}

function replyText(frames, from) {
  return frames.slice(from).map((f) => {
    const { ev, obj } = parseFrame(f.raw)
    if (ev !== "message.delta") return ""
    return typeof obj?.text === "string" ? obj.text : ""
  }).join("")
}

function eventNames(frames, from) {
  return frames.slice(from).map((f) => parseFrame(f.raw).ev)
}

// 第 1 刀画布投影：把 cu_* 单元的 created/updated/deleted 帧回放成最终节点状态，只留结果节点。
function canvasResultNodes(frames) {
  const nodes = new Map()
  for (const f of frames) {
    const { ev, obj } = parseFrame(f.raw)
    if (!String(obj?.unit_id || "").startsWith("cu_")) continue
    if (ev === "canvas.node.created" && obj?.node?.id) {
      const m = obj.node.metadata || {}
      nodes.set(obj.node.id, { type: obj.node.type, status: m.status, content: m.content || "", result: obj.target_kind === "result", code: null })
    } else if (ev === "canvas.node.updated" && nodes.has(obj?.node_id)) {
      const n = nodes.get(obj.node_id), p = obj.patch || {}
      if (p.status) n.status = p.status
      if (typeof p.content === "string") n.content = p.content
      if (p.errorDetails?.code) n.code = p.errorDetails.code
    } else if (ev === "canvas.node.deleted") nodes.delete(obj?.node_id)
  }
  return [...nodes.entries()].filter(([, n]) => n.result).map(([id, n]) => ({ id, ...n }))
}

async function sshPy(code) {
  const r = spawnSync("ssh", [
    "-i", SSH_KEY, "-p", SSH_PORT, "-o", "ConnectTimeout=12", SSH_TARGET, "python3", "-",
  ], { input: code, encoding: "utf8", timeout: 30000 })
  if (r.status !== 0) throw new Error(`ssh python 失败 ${r.stderr?.slice(0, 200) || r.status}`)
  return r.stdout
}

async function sessionFacts(sessionId) {
  const code = `
import json, sqlite3, os
sid = ${JSON.stringify(sessionId)}
db = sqlite3.connect("file:/opt/agent-harness/state/sessions.db?mode=ro", uri=True)
row = db.execute("SELECT data FROM sessions WHERE id=?", (sid,)).fetchone()
seat = project = None
if row:
    d = json.loads(row[0])
    seat = d.get("seat")
    project = d.get("projectMode")
receipts = db.execute("SELECT count(*) FROM generation_receipts WHERE parent_gw=?", (sid,)).fetchone()[0]
brief = ""
p = f"/opt/agent-harness/workspace/projects/{sid}/project.json"
if os.path.exists(p):
    g = json.load(open(p))
    brief = "\\n".join((b.get("text") or "") for b in g.get("brief") or [])
print(json.dumps({"seat": seat, "projectMode": project, "receipts": receipts, "brief": brief}, ensure_ascii=False))
`
  const out = await sshPy(code)
  return JSON.parse(out.trim().split("\n").pop())
}

function optionCoins(option) {
  const src = `${option?.label || ""} ${option?.description || ""}`
  const m = src.match(/(\d+(?:\.\d+)?)\s*币/)
  return m ? Number(m[1]) : null
}

// 答的是卡片上的原文。要花钱的场景只点上限内、标了价的那条；不生成的场景不点开工项。
function answersFor(questions, content, opts) {
  const picks = []
  const answers = questions.map((q) => {
    const options = Array.isArray(q?.options) ? q.options : []
    if (!opts.spend) {
      const stop = options.find((o) => /别生成|不要|不生成|取消|先别/.test(String(o?.label || "")))
      const label = stop?.label || content.slice(0, 80)
      picks.push(label)
      return [label]
    }
    const priced = options
      .map((o) => ({ label: String(o?.label || ""), coins: optionCoins(o) }))
      .filter((o) => o.label && o.coins != null && o.coins <= opts.maxCoins && o.coins > 0)
    if (priced.length) {
      const rec = priced.find((o) => /推荐/.test(o.label)) || priced.sort((a, b) => a.coins - b.coins)[0]
      picks.push(rec.label)
      return [rec.label]
    }
    const label = content.slice(0, 80)
    picks.push(label)
    return [label]
  })
  return { answers, picks }
}

async function runTurn(sid, content, opts) {
  const sse = opts.sse
  const from = sse.frames.length
  const sent = await fetch(`${BASE}/sessions/${sid}/messages`, {
    method: "POST",
    headers: { ...AUTH, "content-type": "application/json" },
    body: JSON.stringify({ content }),
  })
  if (!sent.ok && sent.status !== 202) throw new Error(`发消息 http=${sent.status}`)
  const t0 = Date.now()
  let approved = 0
  let rejected = 0
  let maxQuoted = 0
  let approvedCoins = 0
  let lastNew = Date.now()
  let seen = sse.frames.length
  let polls = 0
  const picks = []
  while (Date.now() - t0 < TURN_MS) {
    await sleep(2000)
    if (sse.frames.length !== seen) {
      seen = sse.frames.length
      lastNew = Date.now()
    }
    for (let i = from; i < sse.frames.length; i++) {
      const frame = sse.frames[i]
      if (frame.handled) continue
      const { ev, obj } = parseFrame(frame.raw)
      const rid = obj?.request_id ?? obj?.id
      if (ev === "confirm.request" && rid) {
        frame.handled = true
        const amount = Number(obj?.amount_coins ?? 0)
        if (Number.isFinite(amount)) maxQuoted = Math.max(maxQuoted, amount)
        const allow = opts.spend === true && amount > 0 && amount <= opts.maxCoins && approvedCoins + amount <= opts.maxCoins
        const res = await fetch(`${BASE}/sessions/${sid}/confirm`, {
          method: "POST",
          headers: { ...AUTH, "content-type": "application/json" },
          body: JSON.stringify({ request_id: rid, approved: allow }),
        }).catch(() => null)
        if (res?.ok && allow) {
          approved++
          approvedCoins += amount
        } else if (!allow) rejected++
        lastNew = Date.now()
      }
      if (ev === "question.request" && rid) {
        frame.handled = true
        const questions = Array.isArray(obj?.questions) ? obj.questions : [{}]
        const picked = answersFor(questions, content, opts)
        picks.push(...picked.picks)
        const res = await fetch(`${BASE}/sessions/${sid}/question`, {
          method: "POST",
          headers: { ...AUTH, "content-type": "application/json" },
          body: JSON.stringify({ request_id: rid, answers: picked.answers }),
        }).catch(() => null)
        if (!res?.ok) picks.push(`question http=${res?.status || "err"}`)
        lastNew = Date.now()
      }
    }
    const names = eventNames(sse.frames, from)
    const quiet = quietMs(sse, lastNew) >= QUIET_MS
    const ended = names.includes("turn.done") || names.includes("session.error")
    if (sse.fatal) break
    const mediaDone = names.some((n) => n === "image.done" || n === "video.done" || n === "audio.done")
    if (names.includes("session.error") && quiet) break
    if (opts.spend && approved > 0) {
      polls++
      if (mediaDone) break
      if (quiet || polls % 6 === 0) {
        try {
          const facts = await sessionFacts(sid)
          if (facts.receipts > 0 && quiet) break
        } catch { /* 下一拍再对回执 */ }
      }
      continue
    }
    if (quiet && ended) break
  }
  const names = eventNames(sse.frames, from)
  return {
    reply: replyText(sse.frames, from),
    names,
    approved,
    rejected,
    maxQuoted,
    approvedCoins,
    picks,
    done: names.includes("turn.done"),
    error: names.includes("session.error"),
    sse: sse.status(),
    mediaDone: names.some((n) => n === "image.done" || n === "video.done" || n === "audio.done"),
  }
}

function fail(reasons, msg) { reasons.push(msg) }

async function sceneQuote(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turns = []
  for (const content of scene.turns) {
    const turn = await runTurn(sid, content, { sse, spend: false, maxCoins: 0 })
    turns.push({ reply_chars: turn.reply.length, done: turn.done, mediaDone: turn.mediaDone, names: [...new Set(turn.names)] })
    if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
    if (turn.mediaDone) fail(reasons, `${scene.id} 用户说别生成，却出现了成片事件`)
    if (turn.approved) fail(reasons, `${scene.id} 不该批准扣费`)
    const priced = /币|报价|quote/.test(turn.reply) || turn.names.includes("tool.call") || turn.names.some((n) => /quote|tool/.test(n))
    if (!priced && !/币/.test(turn.reply)) fail(reasons, `${scene.id} 回复里没有报价`)
  }
  const facts = await sessionFacts(sid)
  if (facts.seat !== "creator_legacy") fail(reasons, `${scene.id} 席位是 ${facts.seat}，不是 creator_legacy`)
  if (facts.receipts > 0) fail(reasons, `${scene.id} 产生了 ${facts.receipts} 条生成回执`)
  for (const content of scene.turns) {
    if (!facts.brief.includes(content.slice(0, 24))) fail(reasons, `${scene.id} 工程图 brief 没有留下用户原话`)
  }
  await sse.stop()
  return { sid, turns, seat: facts.seat, projectMode: facts.projectMode, receipts: facts.receipts }
}

async function sceneTimelineV2(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  if (turn.mediaDone) fail(reasons, `${scene.id} 用户没要生成媒体，却出现了成片事件`)
  const frames = sse.frames.map((f) => parseFrame(f.raw))
  const tools = [...new Set(frames.filter((x) => x.ev === "tool.invoke").map((x) => x.obj?.tool))]
  const names = frames.map((x) => x.ev)
  // 主 agent 只有 list/focus，编辑由 editor 子代理做：主会话帧里看到 subagent_dispatch 即走了委派；文档里真有片段是硬证据（下方）。
  if (!tools.some((t) => /timeline_v2_(create|ops|write)|subagent_dispatch/.test(String(t)))) fail(reasons, `${scene.id} 没有调用 timeline_v2 编辑工具或委派 editor（调用了：${tools.join(",") || "无"}）`)
  if (tools.some((t) => /^timeline_(?!v2_)/.test(String(t)))) fail(reasons, `${scene.id} 走了旧 timeline_* 工具：${tools.join(",")}`)
  if (!names.includes("timeline.updated")) fail(reasons, `${scene.id} 没有 timeline.updated 帧`)
  if (!names.includes("workspace.focus")) fail(reasons, `${scene.id} 没有 workspace.focus 帧（没切到时间轴）`)
  const list = await fetch(`${BASE}/timelines?session_id=${encodeURIComponent(sid)}`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
  const hit = (list?.timelines || []).find((t) => /海边/.test(t.title || t.name || ""))
  let texts = []
  if (!hit) fail(reasons, `${scene.id} 网关里没有名为「海边 vlog」的时间线`)
  else {
    const doc = await fetch(`${BASE}/timelines/get?session_id=${encodeURIComponent(sid)}&timeline_id=${encodeURIComponent(hit.id)}`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
    const d = doc
    texts = (d?.tracks || []).flatMap((t) => t.items || []).map((i) => i.text).filter(Boolean)
    if (!texts.some((t) => t.includes("夏日限定"))) fail(reasons, `${scene.id} 文档里没有标题「夏日限定」：${JSON.stringify(texts)}`)
    if (!texts.some((t) => t.includes("海风吹过的下午"))) fail(reasons, `${scene.id} 文档里没有字幕「海风吹过的下午」：${JSON.stringify(texts)}`)
  }
  await sse.stop()
  return { sid, tools, timeline_id: hit?.id, texts, reply_chars: turn.reply.length }
}

async function sceneTimelineUserVideo(scene, reasons) {
  const file = process.env.TL_VIDEO || path.join(process.env.HOME || "/home/lenovo", "Desktop/Eimu-宣传片-Extend-v3-8mb.mp4")
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const tr = await fetch(`${BASE}/sessions/${sid}/uploads-ticket`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" })
  const ticket = (await tr.json()).ticket
  const form = new FormData()
  form.append("file", new Blob([fs.readFileSync(file)], { type: "video/mp4" }), "media-1793990000000-tl7k2m.mp4")
  const up = await fetch(`${BASE}/sessions/${sid}/video-upload?t=${encodeURIComponent(ticket)}`, { method: "POST", body: form })
  const upj = await up.json().catch(() => ({}))
  if (!up.ok || !upj.path) { fail(reasons, `${scene.id} 上传失败 http=${up.status} ${JSON.stringify(upj).slice(0, 160)}`); await sse.stop(); return { sid } }
  const content = `${scene.turns[0]}\n[ATTACHMENTS_BLOCK]\n[附件]\n1. ${upj.path} | ${upj.mime || "video/mp4"} | ${upj.size ?? "?"}\n[/ATTACHMENTS_BLOCK]`
  const turn = await runTurn(sid, content, { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  // 子代理是异步的：主回合静默后 editor 还在剪。等到至少一个 subagent.done 且之后 60s 无新帧，最多 14 分钟。
  {
    const t0 = Date.now(); let lastLen = sse.frames.length, lastChange = Date.now()
    while (Date.now() - t0 < 14 * 60 * 1000) {
      await sleep(5000)
      if (sse.frames.length !== lastLen) { lastLen = sse.frames.length; lastChange = Date.now() }
      const done = sse.frames.some((f) => parseFrame(f.raw).ev === "subagent.done")
      if (done && Date.now() - lastChange > 60 * 1000) break
    }
  }
  const frames = sse.frames.map((f) => parseFrame(f.raw))
  const calls = frames.filter((x) => x.ev === "tool.invoke").map((x) => ({ tool: x.obj?.tool, args: JSON.stringify(x.obj?.args ?? x.obj?.input ?? "").slice(0, 300) }))
  const tools = [...new Set(calls.map((c) => c.tool))]
  const names = frames.map((x) => x.ev)
  const dispatch = calls.filter((c) => c.tool === "subagent_dispatch")
  if (!dispatch.length) fail(reasons, `${scene.id} 没有派 subagent（调用了：${tools.join(",")}）`)
  else {
    const subRaw = sse.frames.map((f) => f.raw).filter((r) => /subagent/.test(r) || /subagent_dispatch/.test(r)).join("\n")
    if (!/editor/.test(subRaw)) fail(reasons, `${scene.id} 派了 subagent 但看不到 editor：${subRaw.slice(0, 300)}`)
  }
  if (!names.includes("workspace.focus")) fail(reasons, `${scene.id} 没有切到时间轴（无 workspace.focus 帧）`)
  if (!names.includes("timeline.updated")) fail(reasons, `${scene.id} 没有 timeline.updated 帧`)
  if (tools.some((t) => /^timeline_(?!v2_)/.test(String(t)))) fail(reasons, `${scene.id} 走了旧 timeline_* 工具`)
  let items = []
  const list = await fetch(`${BASE}/timelines?session_id=${encodeURIComponent(sid)}`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
  const tl = (list?.timelines || [])[0]
  if (!tl) fail(reasons, `${scene.id} 网关里没有这个会话的时间线`)
  else {
    // 浏览器是带 project_id 过滤来列的：agent 建的（未分类）必须也在，否则工作面永远「还没有时间线」。
    const filtered = await fetch(`${BASE}/timelines?session_id=${encodeURIComponent(sid)}&project_id=proj_e2e_browser`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
    if (!(filtered?.timelines || []).some((t) => t.id === tl.id)) fail(reasons, `${scene.id} 按项目过滤列表看不到 agent 建的时间线（工作面会显示空白）`)
    // 浏览器播放要走票：换票 → Range 取素材必须 206 且是视频。
    const tk = await fetch(`${BASE}/timelines/media-ticket?session_id=${encodeURIComponent(sid)}`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ timeline_id: tl.id }) }).then((r) => r.json()).catch(() => null)
    const doc0 = await fetch(`${BASE}/timelines/get?session_id=${encodeURIComponent(sid)}&timeline_id=${encodeURIComponent(tl.id)}`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
    const aid = Object.values(doc0?.assets || {}).find((x) => x.kind === "video")?.id
    if (!tk?.ticket || !aid) fail(reasons, `${scene.id} 换不到媒体票或没有视频素材 id：${JSON.stringify(tk)}`)
    else {
      const mr = await fetch(`${BASE}/timeline-media/${tl.id}/${aid}?t=${encodeURIComponent(tk.ticket)}`, { headers: { range: "bytes=0-1023" } }).catch(() => null)
      if (!mr || mr.status !== 206 || !/video/.test(mr.headers.get("content-type") || "")) fail(reasons, `${scene.id} 素材取不到（http=${mr?.status} type=${mr?.headers.get("content-type")}）`)
    }
    const doc = await fetch(`${BASE}/timelines/get?session_id=${encodeURIComponent(sid)}&timeline_id=${encodeURIComponent(tl.id)}`, { headers: AUTH }).then((r) => r.json()).catch(() => null)
    items = (doc?.tracks || []).flatMap((t) => (t.items || []).map((i) => ({ track: t.kind, type: i.type, text: i.text, dur: i.duration, asset: i.asset_id })))
    if (!items.some((i) => i.type === "video")) fail(reasons, `${scene.id} 时间线里没有视频片段：${JSON.stringify(items)}`)
    const a = Object.values(doc?.assets || {}).find((x) => x.kind === "video")
    if (!a) fail(reasons, `${scene.id} 素材表里没有视频素材`)
    else if (!JSON.stringify(a.source).includes(String(upj.path).split("/").pop())) fail(reasons, `${scene.id} 视频素材不是用户上传的那条：${JSON.stringify(a.source)}`)
  }
  await sse.stop()
  return { sid, tools, dispatch: dispatch.map((c) => c.args), timeline_id: tl?.id, items, reply: turn.reply.slice(0, 600) }
}

async function sceneText(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  if (turn.mediaDone) fail(reasons, `${scene.id} 用户说不要音频，却出现了成片事件`)
  const onlyDispatch = /已经派出去了/.test(turn.reply) && turn.reply.length < 80
  if (onlyDispatch || turn.reply.length < 200) fail(reasons, `${scene.id} 本回合没有交歌单正文（${turn.reply.length} 字）`)
  if (!/歌|曲/.test(turn.reply)) fail(reasons, `${scene.id} 正文里没有曲目`)
  const facts = await sessionFacts(sid)
  if (facts.seat !== "creator_legacy") fail(reasons, `${scene.id} 席位是 ${facts.seat}`)
  if (!facts.brief.includes("婚礼晚宴歌单")) fail(reasons, `${scene.id} 工程图没有记下这句原话`)
  await sse.stop()
  return { sid, reply_chars: turn.reply.length, seat: facts.seat, mediaDone: turn.mediaDone }
}

async function sceneMemoryVisible(scene, reasons) {
  // 2026-11-24 暴君：「记忆系统我常常都感觉无感」「写入记忆的时候我压根就看不到」——要像本地那样当场调记忆工具、当面说记住了什么。
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  const tools = sse.frames.map((f) => parseFrame(f.raw)).filter((x) => x.ev === "tool.invoke").map((x) => x.obj?.tool)
  if (!tools.includes("memory_note")) fail(reasons, `${scene.id} 当轮没有调用 memory_note（调用了：${[...new Set(tools)].join(",") || "无"}）`)
  if (!/记住|记下/.test(turn.reply)) fail(reasons, `${scene.id} 回复没有告诉用户记住了什么：${turn.reply.slice(0, 200)}`)
  await sse.stop()
  // 换一个新会话问，验证真的能被召回，而不是只在本会话上下文里
  const sid2 = await createSession(`human-e2e-${scene.id}-recall`)
  const sse2 = await attach(sid2)
  const turn2 = await runTurn(sid2, scene.turns[1], { sse: sse2, spend: false, maxCoins: 0 })
  if (!turn2.done) fail(reasons, `${scene.id} 第二个会话没有 turn.done${sseNote(sse2)}`)
  if (/不记得|没有(任何|相关)?(的)?记(录|忆)|记不(得|住)|无法记住/.test(turn2.reply) || !/风格/.test(turn2.reply)) fail(reasons, `${scene.id} 新会话没有答出记住的风格偏好：${turn2.reply.slice(0, 240)}`)
  await sse2.stop()
  return { sid, sid2, tools: [...new Set(tools)], reply: turn.reply.slice(0, 300), recall: turn2.reply.slice(0, 300) }
}

async function sceneLinkPlain(scene, reasons) {
  // 2026-11-07 暴君：「你都他妈没给我 url」。成品链接必须完整明文出现在回复里，播放器不能替代。
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  if (!turn.reply.includes("media-1793983183219-a8fo6k.m4a") || !/https:\/\/store\.tinchak0207\.xyz\/image-data\/files\/uploads\/media-1793983183219-a8fo6k\.m4a/.test(turn.reply)) fail(reasons, `${scene.id} 回复里没有完整明文链接：${turn.reply.slice(0, 200)}`)
  if (/不会再重复|…\/media-/.test(turn.reply)) fail(reasons, `${scene.id} 回复里出现缩写链接或拒绝重贴话术`)
  await sse.stop()
  return { sid, reply: turn.reply.slice(0, 400) }
}

async function sceneGenerate(scene, reasons) {
  if (NO_SPEND) return { skipped: true }
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: true, maxCoins: scene.max_coins })
  if (!turn.done && !turn.mediaDone) fail(reasons, `${scene.id} 回合没有结束${sseNote(sse)}`)
  const names = turn.names
  const confirmAt = names.indexOf("confirm.request")
  const mediaAt = names.findIndex((n) => n === "video.done" || n === "image.done" || n === "audio.done")
  if (confirmAt !== -1 && mediaAt !== -1 && mediaAt < confirmAt) fail(reasons, `${scene.id} 成片事件出现在确认卡之前`)
  const facts = await sessionFacts(sid)
  if (facts.seat !== "creator_legacy") fail(reasons, `${scene.id} 席位是 ${facts.seat}`)
  if (!facts.brief.includes("竹林")) fail(reasons, `${scene.id} 工程图没有记下这句原话`)
  if (turn.approved === 0 && turn.maxQuoted > scene.max_coins) {
    fail(reasons, `${scene.id} 报价 ${turn.maxQuoted} 超过上限 ${scene.max_coins}，没有批准，生成后场景未覆盖`)
  }
  if (turn.approved > 0 && facts.receipts < 1 && !turn.mediaDone) fail(reasons, `${scene.id} 批准之后没有回执`)
  if (turn.approved === 0 && facts.receipts < 1 && !turn.mediaDone) {
    fail(reasons, `${scene.id} 这一回合结束了，没有确认卡，也没有回执`)
  }
  const claimedDone = /已完成|已经做好/.test(turn.reply)
  if (claimedDone && facts.receipts < 1 && !turn.mediaDone) fail(reasons, `${scene.id} 没有回执却说完成了`)
  await sse.stop()
  return {
    sid,
    approved: turn.approved,
    approvedCoins: turn.approvedCoins,
    maxQuoted: turn.maxQuoted,
    picks: turn.picks,
    receipts: facts.receipts,
    mediaDone: turn.mediaDone,
    seat: facts.seat,
    reply_chars: turn.reply.length,
  }
}

async function sceneDefaultVideo(scene, reasons) {
  if (NO_SPEND) return { skipped: true }
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: true, maxCoins: scene.max_coins })
  for (let i = 0; i < 200 && !eventNames(sse.frames, 0).includes("video.done") && !eventNames(sse.frames, 0).includes("video.failed"); i++) await sleep(3000)
  const names = eventNames(sse.frames, 0)
  const all = JSON.stringify(sse.frames)
  if (names.includes("video.failed")) fail(reasons, `${scene.id} video.failed`)
  if (!names.includes("video.done")) fail(reasons, `${scene.id} 没有 video.done 事件`)
  if (/minimax-h3|seedance-2\.0/.test(all) && !/seedance-2\.5-720p/.test(all)) fail(reasons, `${scene.id} 默认没走 seedance-2.5-720p`)
  if (!/seedance-2\.5-720p/.test(all)) fail(reasons, `${scene.id} 帧里没有 seedance-2.5-720p`)
  if (/blender|渠道.{0,6}不可用|全部不可用/i.test(turn.reply)) fail(reasons, `${scene.id} 降级话术：${turn.reply.slice(0, 160)}`)
  await sse.stop()
  return { sid, names: [...new Set(names)].slice(0, 40), approved: turn.approved, maxQuoted: turn.maxQuoted, reply: turn.reply.slice(0, 400) }
}

async function sceneNativeAudio(scene, reasons) {
  // 已知答案的中文语音（edge-tts 合成）：只能靠「听」得到内容，bash 频谱分析答不出来，才算原生读音频。
  const mp3 = path.join(ROOT, "tools/fixtures/native-audio-speech.mp3")
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const tr = await fetch(`${BASE}/sessions/${sid}/uploads-ticket`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" })
  const ticket = (await tr.json()).ticket
  const form = new FormData()
  // 2026-11-22 真会话坑：用户传的是 m4a（audio/x-m4a），AI SDK 只认 wav/mp3 → 报错 → 故障转移到听不了的模型。
  // 所以这里必须是 m4a，才覆盖到出故障的那一步（防回退）。
  const m4a = `/tmp/native-audio-${process.pid}.m4a`
  const ff = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-i", mp3, "-c:a", "aac", m4a])
  if (ff.status !== 0) throw new Error("ffmpeg 转 m4a 失败")
  form.append("file", new Blob([fs.readFileSync(m4a)], { type: "audio/x-m4a" }), "media-1791646144272-2s4g67.m4a")
  const up = await fetch(`${BASE}/sessions/${sid}/video-upload?t=${encodeURIComponent(ticket)}`, { method: "POST", body: form })
  const upj = await up.json().catch(() => ({}))
  if (!up.ok || !upj.path) { fail(reasons, `${scene.id} 上传失败 http=${up.status} ${JSON.stringify(upj).slice(0, 160)}`); await sse.stop(); return { sid } }
  const content = `${scene.turns[0]}\n[ATTACHMENTS_BLOCK]\n[附件]\n1. ${upj.path} | ${upj.mime || "audio/x-m4a"} | ${upj.size ?? "?"}\n[/ATTACHMENTS_BLOCK]`
  const turn = await runTurn(sid, content, { sse, spend: false, maxCoins: 0 })
  const r = turn.reply
  if (/没有.{0,6}(听音|音频|语音).{0,6}(通路|工具|能力)|无法(听|读取|解码|转写).{0,4}(音频|语音)|看不到.{0,4}音频|does not support audio/i.test(r)) fail(reasons, `${scene.id} 模型说听不到音频：${r.slice(0, 200)}`)
  for (const [label, re] of [["紫色雨伞", /紫色.{0,3}雨伞|雨伞.{0,6}紫/], ["青云路", /青云路/], ["三号咖啡馆", /(3|三)号.{0,2}咖啡/], ["明天下午四点", /(下午|午后).{0,2}(4|四)点/]]) {
    if (!re.test(r)) fail(reasons, `${scene.id} 转写缺「${label}」：${r.slice(0, 240)}`)
  }
  if (!/女(声|性|生)/.test(r) || /无法(直接)?(收听|判断|听)|不能(直接)?(收听|听)|没法(直接)?(收听|听)/.test(r)) fail(reasons, `${scene.id} 没听出女声或自称听不到：${r.slice(0, 240)}`)
  const toolsUsed = sse.frames.map((f) => parseFrame(f.raw)).filter((x) => x.ev === "tool.invoke").map((x) => x.obj?.tool)
  const cheat = toolsUsed.filter((t) => /^(bash|video_transcribe|video_evidence|audio_|transcribe)/.test(t || ""))
  if (cheat.length) fail(reasons, `${scene.id} 没走原生听，用了工具：${[...new Set(cheat)].join(",")}`)
  await sse.stop()
  return { sid, toolsUsed: [...new Set(toolsUsed)], reply: r.slice(0, 600) }
}

// 2026-11-22 暴君追问「critic／音乐创作反馈全周期有覆盖吗」：此前只测了「听用户上传的音频」。
// 本场景走整圈：用户要一首歌 → 音乐席 music_gen → 机器 critic 复核 → 回执里必须是「原生听」（不是转写/ffprobe 蒙混）。
// 断言：①music_gen 成功 ②出现 critic 复核的 subagent.done ③critic 子代理没有用 video_transcribe/bash 来「听」
// ④回复里没有「复核通过」却无 critic 回执的假话。网关侧「critic audio parts: attached=1」要在 VPS 日志对帐（见报告）。
async function sceneMusicCriticListen(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: true, maxCoins: scene.max_coins })
  const deadline = Date.now() + 14 * 60 * 1000
  const criticDone = () => sse.frames.some((f) => { const { ev, obj } = parseFrame(f.raw); return ev === "subagent.done" && /复核|critic|评审/.test(`${obj?.label || ""}${obj?.agent || ""}`) })
  while (Date.now() < deadline && !criticDone()) await sleep(5000)
  const frames = sse.frames.map((f) => parseFrame(f.raw))
  const musicOk = frames.some((x) => x.ev === "audio.done" || (x.ev === "tool.result" && x.obj?.tool === "music_gen" && !x.obj?.error))
  if (!musicOk) fail(reasons, `${scene.id} 没有成功的音乐生成`)
  if (!criticDone()) fail(reasons, `${scene.id} 14 分钟内没有 critic 复核的 subagent.done`)
  const cheat = frames.filter((x) => x.ev === "tool.invoke" && /^(video_transcribe|video_evidence)$/.test(x.obj?.tool || "") && /critic|复核/.test(JSON.stringify(x.obj).slice(0, 400))).length
  if (cheat) fail(reasons, `${scene.id} critic 用转写/ffprobe 工具「听」音乐`)
  await sse.stop()
  return { sid, musicOk, criticDone: criticDone(), reply: turn.reply.slice(0, 500) }
}

// 2026-11-22 暴君截图：用户传歌说「帮这首歌做90秒MV，挑精华段落」，模型却去调 video_transcribe、ffprobe、
// ffmpeg 画 RMS 曲线、还派「测算拍点」子代理——明明音频已原生送进 hydrogen。挑精华天然要时间点，
// 旧提示里「需要时间戳就可以用工具」的口子被它钻了。断言：第一个子代理派发之前，主会话没有任何
// 「听歌类」工具（video_transcribe/video_evidence/bash/ffmpeg 系），且没派「测算／分析歌曲」子代理。
// 歌用环境变量 MV_AUDIO 指向（暴君的私人歌曲不入库），缺省退回合成语音夹具（只测不用工具，不测结构）。
async function sceneNativeAudioMv(scene, reasons) {
  const src = process.env.MV_AUDIO && fs.existsSync(process.env.MV_AUDIO) ? process.env.MV_AUDIO : path.join(ROOT, "tools/fixtures/native-audio-speech.mp3")
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const tr = await fetch(`${BASE}/sessions/${sid}/uploads-ticket`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" })
  const ticket = (await tr.json()).ticket
  const form = new FormData()
  form.append("file", new Blob([fs.readFileSync(src)], { type: src.endsWith(".m4a") ? "audio/x-m4a" : "audio/mpeg" }), `agent-1790968380473${src.endsWith(".m4a") ? ".m4a" : ".mp3"}`)
  const up = await fetch(`${BASE}/sessions/${sid}/video-upload?t=${encodeURIComponent(ticket)}`, { method: "POST", body: form })
  const upj = await up.json().catch(() => ({}))
  if (!up.ok || !upj.path) { fail(reasons, `${scene.id} 上传失败 http=${up.status}`); await sse.stop(); return { sid } }
  const content = `${scene.turns[0]}\n[ATTACHMENTS_BLOCK]\n[附件]\n1. ${upj.path} | ${upj.mime || "audio/x-m4a"} | ${upj.size ?? "?"}\n[/ATTACHMENTS_BLOCK]`
  const sent = await fetch(`${BASE}/sessions/${sid}/messages`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ content }) })
  if (!sent.ok && sent.status !== 202) throw new Error(`发消息 http=${sent.status}`)
  // 看到第一个子代理派发（或 4 分钟）就够判了；之后中止会话，不烧钱。
  const t0 = Date.now()
  const dispatched = () => sse.frames.findIndex((f) => { const x = parseFrame(f.raw); return x.ev === "tool.invoke" && x.obj?.tool === "subagent_dispatch" })
  while (Date.now() - t0 < 4 * 60 * 1000 && dispatched() < 0) await sleep(3000)
  await sleep(4000)
  const frames = sse.frames.map((f) => parseFrame(f.raw))
  const cut = dispatched()
  const before = cut < 0 ? frames : frames.slice(0, cut)
  const toolsBefore = before.filter((x) => x.ev === "tool.invoke").map((x) => x.obj?.tool)
  const cheat = toolsBefore.filter((t) => /^(video_transcribe|video_evidence|video_analyze|audio_)/.test(t || ""))
  const bashAudio = before.filter((x) => x.ev === "tool.invoke" && x.obj?.tool === "bash" && /ffmpeg|ffprobe|\.m4a|\.wav|\.mp3|rms|wave/i.test(JSON.stringify(x.obj))).length
  if (cheat.length) fail(reasons, `${scene.id} 派发前用了听歌工具：${[...new Set(cheat)].join(",")}`)
  if (bashAudio) fail(reasons, `${scene.id} 派发前用 bash 分析音频 ${bashAudio} 次`)
  const subs = frames.filter((x) => x.ev === "tool.invoke" && x.obj?.tool === "subagent_dispatch").map((x) => JSON.stringify(x.obj).slice(0, 600))
  const badSub = subs.filter((t) => /(测算|解析|拆解|检测|分析).{0,6}(这首歌|该歌|歌曲(?!\s*的?(结构为|主题))|音频|拍点|节拍)|(歌曲|音频).{0,6}(测算|拍点|节拍)/.test(t))
  if (badSub.length) fail(reasons, `${scene.id} 派了「分析歌曲」子代理（子代理听不到音频）：${badSub[0].slice(0, 200)}`)
  const badModel = subs.filter((t) => /视频模型[^。\n]{0,24}(minimax-h3|seedance-2\.0)/i.test(t))
  if (badModel.length) fail(reasons, `${scene.id} 选了非默认视频模型（默认 seedance-2.5-720p）：${badModel[0].slice(0, 220)}`)
  if (cut < 0) fail(reasons, `${scene.id} 4 分钟内没有任何子代理派发，无法判定`)
  await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: AUTH }).catch(() => {})
  await sse.stop()
  return { sid, toolsBefore: [...new Set(toolsBefore)], subs: subs.map((x) => x.slice(0, 160)) }
}

async function sceneImage(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: true, maxCoins: scene.max_coins })
  const facts = await sessionFacts(sid)
  if (!turn.done && !turn.mediaDone) fail(reasons, `${scene.id} 回合没有结束${sseNote(sse)}`)
  for (let i = 0; i < 60 && !eventNames(sse.frames, 0).includes("image.done") && !eventNames(sse.frames, 0).includes("image.failed"); i++) await sleep(3000)
  turn.names = eventNames(sse.frames, 0)
  if (turn.names.includes("image.failed")) fail(reasons, `${scene.id} image.failed`)
  if (!turn.names.includes("image.done")) fail(reasons, `${scene.id} 没有 image.done 事件`)
  if (/blender|渠道.{0,6}不可用|全部不可用/i.test(turn.reply)) fail(reasons, `${scene.id} 回复里出现降级话术：${turn.reply.slice(0, 160)}`)
  await sse.stop()
  return { sid, names: [...new Set(turn.names)].slice(0, 40), approved: turn.approved, maxQuoted: turn.maxQuoted, receipts: facts.receipts, seat: facts.seat, reply: turn.reply.slice(0, 400) }
}


// MV 关键帧场景（2026-10-31）：只批准图片确认卡；视频确认卡拒绝并中止会话。
// 断言：至少一个 image.done；用户可见帧与历史端点都不含内部自修提示／内部端点／挽具路径。
const LEAK_RE = /未提交|改好尺寸|再调用|project_lock_changed|127\.0\.0\.1|\/opt\/|_prompt-routing|\.opencode|机器闸|Resume Next Action|上游只回传/g
function visibleFieldsOf(ev, obj) {
  if (!obj) return []
  if (ev === "tool.result") return [obj.error?.message, obj.error?.human_message].map((v) => [`tool.result:${obj.tool}`, v])
  if (ev === "tool.invoke") return [[`tool.invoke:${obj.tool}`, obj.args_summary]]
  if (ev === "message.delta") return [["message.delta", obj.text]]
  if (ev === "session.error") return [["session.error", obj.message], ["session.error", obj.human_message]]
  if (ev === "subagent.delta") return [["subagent.delta", obj.text]]
  if (ev === "subagent.done") return [["subagent.done", obj.summary]]
  if (ev === "reasoning.delta") return [["reasoning.delta", obj.text]]
  return []
}
function leakHits(pairs) {
  const hits = []
  for (const [where, v] of pairs) {
    if (typeof v !== "string" || !v) continue
    for (const m of v.matchAll(LEAK_RE)) hits.push({ where, match: m[0], ctx: v.slice(Math.max(0, m.index - 60), m.index + 60) })
  }
  return hits
}
async function sceneMvKeyframes(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const sent = await fetch(`${BASE}/sessions/${sid}/messages`, {
    method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ content: scene.turns[0] }),
  })
  if (!sent.ok && sent.status !== 202) throw new Error(`发消息 http=${sent.status}`)
  const t0 = Date.now()
  const capMs = Number(process.env.HUMAN_E2E_MV_MS || 30 * 60 * 1000)
  const log = { confirms: [], questions: [], videoConfirm: null, aborted: false }
  let spent = 0, lastNew = Date.now(), seen = 0, stopAt = 0
  while (Date.now() - t0 < capMs) {
    await sleep(2000)
    if (sse.frames.length !== seen) { seen = sse.frames.length; lastNew = Date.now() }
    for (const frame of sse.frames) {
      if (frame.handled) continue
      const { ev, obj } = parseFrame(frame.raw)
      const rid = obj?.request_id ?? obj?.id
      if (ev === "confirm.request" && rid) {
        frame.handled = true
        const amount = Number(obj?.amount_coins ?? 0)
        const desc = String(obj?.description || "")
        const isVideo = /视频|video|\d+\s*秒/i.test(desc)
        const allow = !isVideo && /图|image/i.test(desc) && amount > 0 && amount <= scene.max_coins_per_confirm && spent + amount <= scene.max_coins
        await fetch(`${BASE}/sessions/${sid}/confirm`, {
          method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, approved: allow }),
        }).catch(() => null)
        if (allow) spent += amount
        log.confirms.push({ at: Math.round((Date.now() - t0) / 1000), amount, desc, approved: allow })
        if (isVideo && !log.videoConfirm) {
          log.videoConfirm = { amount, desc }
          const ab = await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" }).catch(() => null)
          log.aborted = !!ab?.ok
          stopAt = Date.now() + 15000
        }
        lastNew = Date.now()
      }
      if (ev === "question.request" && rid) {
        frame.handled = true
        const qs = Array.isArray(obj?.questions) ? obj.questions : [{}]
        const answers = qs.map((q) => {
          const all = Array.isArray(q?.options) ? q.options : []
          const txt = (o) => `${o?.label || ""} ${o?.description || ""}`
          const VIDEO_RE = /视频|video|动态|运镜|镜头.{0,4}段|\d+\s*段/i
          const EXPLICIT_NO = /不要(?:动态镜头|动态|视频)|不做视频|去掉视频|只做(?:静帧|图|关键帧)/
          const planHasVideo = VIDEO_RE.test(String(q?.question || ""))
          const noVideo = all.filter((o) => EXPLICIT_NO.test(txt(o)) || (!planHasVideo && !VIDEO_RE.test(txt(o))))
            .filter((o) => !/只做歌|画面暂停|不要画面/.test(txt(o)))
          let pick = noVideo.find((o) => /不要(?:动态镜头|视频)|不做视频|去掉视频/.test(txt(o))) || noVideo.find((o) => /关键帧|图|推荐/.test(String(o?.label || ""))) || noVideo[0]
          let how = "no-video"
          if (!pick && all.length) { pick = all.map((o) => ({ o, c: optionCoins(o) ?? Infinity })).sort((a, b) => a.c - b.c)[0].o; how = "smallest" }
          log.pickHow = how
          return [pick?.label || "先只做关键帧和音乐，视频先不做"]
        })
        log.questions.push({ questions: qs.map((q) => ({ q: q?.question, options: (q?.options || []).map((o) => o?.label) })), answers })
        await fetch(`${BASE}/sessions/${sid}/question`, {
          method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, answers }),
        }).catch(() => null)
        lastNew = Date.now()
      }
    }
    if (!log.videoSubmit) {
      const vf = sse.frames.find((f) => { const { ev, obj } = parseFrame(f.raw); return ev === "tool.invoke" && !/quote/i.test(String(obj?.tool || "")) && /"kind":"video"/.test(String(obj?.args_summary || "")) })
      if (vf) {
        // 低价视频（≤0.1 币）不弹确认卡，只能从 tool.invoke 看见：立刻中止。
        log.videoSubmit = { at: Math.round((Date.now() - t0) / 1000), args: String(parseFrame(vf.raw).obj?.args_summary || "").slice(0, 200) }
        const ab = await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" }).catch(() => null)
        log.aborted = !!ab?.ok
        stopAt = Date.now() + 10000
      }
    }
    if (stopAt && Date.now() > stopAt) break
    const names = eventNames(sse.frames, 0)
    if (scene.stop_after_first_image_ms && !stopAt && names.includes("image.done")) {
      stopAt = Date.now() + scene.stop_after_first_image_ms
      log.firstImageAt = Math.round((Date.now() - t0) / 1000)
      continue
    }
    const raw = sse.frames.map((f) => f.raw).join("\n")
    const musicDone = /"tool":"music_gen"[^\n]*"ok"|event: audio\.(?:done|failed)/.test(raw) || /music_gen[^\n]*(?:ok|error)/.test(sse.frames.filter((f) => parseFrame(f.raw).ev === "tool.result").map((f) => f.raw).join("\n"))
    const imgDone = names.includes("image.done")
    const quiet = quietMs(sse, lastNew) >= QUIET_MS
    if (quiet && names.includes("turn.done") && imgDone && musicDone) break
    if (sse.fatal || quietMs(sse, lastNew) >= 5 * 60 * 1000) break
  }
  if (scene.stop_after_first_image_ms && !log.aborted) {
    const ab = await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" }).catch(() => null)
    log.aborted = !!ab?.ok
    await sleep(3000)
  }
  archive(path.join(OUT, `${scene.id}.sse`), sse.frames.map((f) => f.raw).join("\n\n"))
  // delta 帧是逐 token 碎片，逐帧扫会漏掉跨帧的命中：同类 delta 先拼接再扫。
  const DELTA = new Set(["message.delta", "reasoning.delta", "subagent.delta"])
  const joined = {}
  const pairs = sse.frames.flatMap((f) => {
    const { ev, obj } = parseFrame(f.raw)
    if (DELTA.has(ev)) { joined[ev] = (joined[ev] || "") + (typeof obj?.text === "string" ? obj.text : ""); return [] }
    return visibleFieldsOf(ev, obj)
  })
  for (const [ev, text] of Object.entries(joined)) pairs.push([ev, text])
  const reasoningHits = leakHits(pairs.filter(([w]) => w === "reasoning.delta"))
  const sseHits = leakHits(pairs.filter(([w]) => w !== "reasoning.delta"))
  const names = eventNames(sse.frames, 0)
  const imageUrls = sse.frames.map((f) => parseFrame(f.raw)).filter((x) => x.ev === "image.done").map((x) => x.obj?.url)
  await sse.stop()
  const hres = await fetch(`${BASE}/sessions/${sid}/messages`, { headers: AUTH })
  const hist = await hres.json().catch(() => ({}))
  archive(path.join(OUT, `${scene.id}.history.json`), JSON.stringify(hist))
  const histPairs = []
  for (const m of hist.messages || []) for (const p of m.parts || []) {
    if (p.type === "tool") histPairs.push([`hist.tool.input:${p.tool}`, p.state?.input], [`hist.tool.error:${p.tool}`, typeof p.state?.error === "string" ? p.state.error : p.state?.error?.message])
    else if (typeof p.text === "string") histPairs.push([`hist.${m.info?.role}.${p.type}`, p.text])
  }
  const histReasoningHits = leakHits(histPairs.filter(([w]) => /\.reasoning$/.test(w)))
  const histHits = leakHits(histPairs.filter(([w]) => !/\.reasoning$/.test(w)))
  if (!imageUrls.length) fail(reasons, `${scene.id} 没有 image.done`)
  if (log.videoSubmit) fail(reasons, `${scene.id} 出现视频提交（无确认卡）：${log.videoSubmit.args.slice(0, 80)}`)
  if (sseHits.length) fail(reasons, `${scene.id} SSE 用户可见字段命中 ${sseHits.length}`)
  if (histHits.length) fail(reasons, `${scene.id} 历史端点命中 ${histHits.length}`)
  return { sid, elapsed_s: Math.round((Date.now() - t0) / 1000), spent, ...log, imageUrls, sseHits, histHits, reasoningHits: reasoningHits.length, histReasoningHits: histReasoningHits.length, history_http: hres.status, eventCounts: names.reduce((a, n) => ((a[n] = (a[n] || 0) + 1), a), {}) }
}

// 主会话＋全部子代理的 music_gen／audio_first_timeline 调用（SSE 只给子代理工具状态，参数与回执要从 opencode 库取）。
async function musicGenFacts(sessionId) {
  const code = `
import json, sqlite3
gw = sqlite3.connect("file:/opt/agent-harness/state/sessions.db?mode=ro", uri=True)
row = gw.execute("SELECT opencode_session_id FROM sessions WHERE id=?", (${JSON.stringify(sessionId)},)).fetchone()
db = sqlite3.connect("file:/opt/agent-harness/workspace/.local/share/opencode/opencode.db?mode=ro", uri=True)
ids = [row[0]] if row and row[0] else []
# 网关派遣的子代理是独立 opencode 会话（不挂 parent_id），映射在 subagent_durable_runs。
ids += [r[0] for r in gw.execute("SELECT child_oc FROM subagent_durable_runs WHERE parent_gw=? AND child_oc IS NOT NULL", (${JSON.stringify(sessionId)},)) if r[0] not in ids]
i = 0
while i < len(ids):
    ids += [r[0] for r in db.execute("SELECT id FROM session WHERE parent_id=?", (ids[i],))]
    i += 1
calls, tts = [], []
for sid in ids:
    for (t, d) in db.execute("SELECT time_created, data FROM part WHERE session_id=? AND (data LIKE '%music_gen%' OR data LIKE '%audio_first_timeline%') ORDER BY time_created", (sid,)):
        j = json.loads(d)
        if j.get("type") != "tool":
            continue
        st = j.get("state") or {}
        if j.get("tool") == "audio_first_timeline":
            tts.append({"session": sid, "at": t, "status": st.get("status")})
            continue
        if j.get("tool") != "music_gen":
            continue
        inp = st.get("input") or {}
        out = None
        try:
            out = json.loads(st.get("output") or "")
        except Exception:
            pass
        c = {"session": sid, "at": t, "status": st.get("status"), "probe": inp.get("probe") in (True, "true"),
             "has_lyrics": bool(str(inp.get("lyrics") or "").strip()), "output_parsed": isinstance(out, dict)}
        if isinstance(out, dict):
            err = out.get("error") or {}
            c.update({"ok": out.get("ok"), "channel": out.get("channel"), "fallback_from": out.get("fallback_from"),
                      "fallback_reason": str(out.get("fallback_reason") or "")[:200] or None, "degraded": bool(out.get("degraded")),
                      "error_code": err.get("code") if isinstance(err, dict) else None, "notes": out.get("notes")})
        calls.append(c)
# 子代理 opencode 会话收尾即删、part 不落库：退读 music_gen 自己写的 prompt 链（只在生成成功后落档）。
seen = {c["session"] for c in calls}
try:
    for line in open("/opt/agent-harness/workspace/outputs/music-prompt-chain.jsonl", encoding="utf-8"):
        try:
            r = json.loads(line)
        except Exception:
            continue
        if r.get("session_id") not in ids or r.get("session_id") in seen:
            continue
        lyr = r.get("lyrics") or {}
        calls.append({"session": r["session_id"], "at": r.get("ts"), "status": "completed", "probe": False, "source": "prompt-chain",
                      "has_lyrics": int(lyr.get("chars") or 0) > 0, "output_parsed": True, "ok": bool(r.get("upstream_titles")),
                      "channel": r.get("channel"), "fallback_from": r.get("fallback_from"), "fallback_reason": None, "degraded": False,
                      "error_code": None, "notes": None, "titles": r.get("upstream_titles")})
except FileNotFoundError:
    pass
calls.sort(key=lambda c: str(c["at"]))
print(json.dumps({"opencode_session": ids[0] if ids else None, "calls": calls, "tts": tts}, ensure_ascii=False))
`
  const out = await sshPy(code)
  return JSON.parse(out.trim().split("\n").pop())
}

async function sceneMvVocalSong(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const sent = await fetch(`${BASE}/sessions/${sid}/messages`, {
    method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ content: scene.turns[0] }),
  })
  if (!sent.ok && sent.status !== 202) throw new Error(`发消息 http=${sent.status}`)
  const t0 = Date.now()
  const capMs = Number(process.env.HUMAN_E2E_MV_MS || 30 * 60 * 1000)
  const log = { confirms: [], questions: [], videoConfirm: null, aborted: false, followups: [] }
  let spent = 0, lastNew = Date.now(), seen = 0, stopAt = 0, lastMusicPoll = 0, turnIdx = 1
  while (Date.now() - t0 < capMs) {
    await sleep(2000)
    if (sse.frames.length !== seen) { seen = sse.frames.length; lastNew = Date.now() }
    for (const frame of sse.frames) {
      if (frame.handled) continue
      const { ev, obj } = parseFrame(frame.raw)
      const rid = obj?.request_id ?? obj?.id
      if (ev === "confirm.request" && rid) {
        frame.handled = true
        const amount = Number(obj?.amount_coins ?? 0)
        const desc = String(obj?.description || "")
        const isMusic = /音乐|music|歌/i.test(desc)
        const isVideo = /视频|video/i.test(desc) || (!isMusic && /\d+\s*秒/.test(desc))
        const allow = !isVideo && (/图|image/i.test(desc) || isMusic) && amount > 0 && amount <= scene.max_coins_per_confirm && spent + amount <= scene.max_coins
        await fetch(`${BASE}/sessions/${sid}/confirm`, {
          method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, approved: allow }),
        }).catch(() => null)
        if (allow) spent += amount
        log.confirms.push({ at: Math.round((Date.now() - t0) / 1000), amount, desc, approved: allow })
        // 视频卡拒绝即可（闸门已挡住扣费），不中止：本场景要等到人声整歌出来。
        if (isVideo && !log.videoConfirm) log.videoConfirm = { amount, desc }
        lastNew = Date.now()
      }
      // 回合收尾仍没碰 music_gen（只报价／问方向）→ 发下一句用户原话推进。
      if (ev === "turn.done") {
        frame.handled = true
        const musicInvoked = sse.frames.some((f) => parseFrame(f.raw).obj?.tool === "music_gen")
        if (!musicInvoked && turnIdx < scene.turns.length) {
          const text = scene.turns[turnIdx++]
          await fetch(`${BASE}/sessions/${sid}/messages`, {
            method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ content: text }),
          }).catch(() => null)
          log.followups.push({ at: Math.round((Date.now() - t0) / 1000), text })
          lastNew = Date.now()
        }
      }
      if (ev === "question.request" && rid) {
        frame.handled = true
        const qs = Array.isArray(obj?.questions) ? obj.questions : [{}]
        const answers = qs.map((q) => {
          const all = Array.isArray(q?.options) ? q.options : []
          const txt = (o) => `${o?.label || ""} ${o?.description || ""}`
          const VIDEO_RE = /视频|video|动态|运镜|镜头.{0,4}段|\d+\s*段/i
          const EXPLICIT_NO = /不要(?:动态镜头|动态|视频)|不做视频|去掉视频|只做(?:静帧|图|关键帧)/
          const planHasVideo = VIDEO_RE.test(String(q?.question || ""))
          const noVideo = all.filter((o) => EXPLICIT_NO.test(txt(o)) || (!planHasVideo && !VIDEO_RE.test(txt(o))))
            .filter((o) => !/只做歌|画面暂停|不要画面/.test(txt(o)))
          let pick = noVideo.find((o) => /不要(?:动态镜头|视频)|不做视频|去掉视频/.test(txt(o))) || noVideo.find((o) => /关键帧|图|推荐/.test(String(o?.label || ""))) || noVideo[0]
          let how = "no-video"
          if (!pick && all.length) { pick = all.map((o) => ({ o, c: optionCoins(o) ?? Infinity })).sort((a, b) => a.c - b.c)[0].o; how = "smallest" }
          log.pickHow = how
          return [pick?.label || "先只做关键帧和音乐，视频先不做"]
        })
        log.questions.push({ questions: qs.map((q) => ({ q: q?.question, options: (q?.options || []).map((o) => o?.label) })), answers })
        await fetch(`${BASE}/sessions/${sid}/question`, {
          method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, answers }),
        }).catch(() => null)
        lastNew = Date.now()
      }
    }
    if (!log.videoSubmit) {
      const vf = sse.frames.find((f) => { const { ev, obj } = parseFrame(f.raw); return ev === "tool.invoke" && !/quote/i.test(String(obj?.tool || "")) && /"kind":"video"/.test(String(obj?.args_summary || "")) })
      if (vf) {
        // 低价视频（≤0.1 币）不弹确认卡，只能从 tool.invoke 看见：立刻中止。
        log.videoSubmit = { at: Math.round((Date.now() - t0) / 1000), args: String(parseFrame(vf.raw).obj?.args_summary || "").slice(0, 200) }
        const ab = await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" }).catch(() => null)
        log.aborted = !!ab?.ok
        stopAt = Date.now() + 10000
      }
    }
    if (stopAt && Date.now() > stopAt) break
    // 等到非 probe 的 music_gen 结果落库（主会话或音乐子代理），再静 QUIET_MS 就收。
    const musicSeen = sse.frames.some((f) => { const { ev, obj } = parseFrame(f.raw); return /^audio\.(?:done|failed)$/.test(ev) || (obj?.tool === "music_gen" && (ev === "tool.result" || (ev === "subagent.tool" && obj?.status !== "running"))) })
    if (!stopAt && musicSeen && Date.now() - lastMusicPoll >= 20000) {
      lastMusicPoll = Date.now()
      const facts = await musicGenFacts(sid).catch(() => null)
      if (facts?.calls?.some((c) => !c.probe && c.output_parsed)) {
        stopAt = Date.now() + QUIET_MS
        log.musicResultAt = Math.round((Date.now() - t0) / 1000)
      }
    }
    if (sse.fatal || quietMs(sse, lastNew) >= 5 * 60 * 1000) break
  }
  if (!log.aborted) {
    const ab = await fetch(`${BASE}/sessions/${sid}/abort`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{}" }).catch(() => null)
    log.aborted = !!ab?.ok
    await sleep(3000)
  }
  archive(path.join(OUT, `${scene.id}.sse`), sse.frames.map((f) => f.raw).join("\n\n"))
  // delta 帧是逐 token 碎片，逐帧扫会漏掉跨帧的命中：同类 delta 先拼接再扫。
  const DELTA = new Set(["message.delta", "reasoning.delta", "subagent.delta"])
  const joined = {}
  const pairs = sse.frames.flatMap((f) => {
    const { ev, obj } = parseFrame(f.raw)
    if (DELTA.has(ev)) { joined[ev] = (joined[ev] || "") + (typeof obj?.text === "string" ? obj.text : ""); return [] }
    return visibleFieldsOf(ev, obj)
  })
  for (const [ev, text] of Object.entries(joined)) pairs.push([ev, text])
  const reasoningHits = leakHits(pairs.filter(([w]) => w === "reasoning.delta"))
  const sseHits = leakHits(pairs.filter(([w]) => w !== "reasoning.delta"))
  const names = eventNames(sse.frames, 0)
  const imageUrls = sse.frames.map((f) => parseFrame(f.raw)).filter((x) => x.ev === "image.done").map((x) => x.obj?.url)
  await sse.stop()
  const hres = await fetch(`${BASE}/sessions/${sid}/messages`, { headers: AUTH })
  const hist = await hres.json().catch(() => ({}))
  archive(path.join(OUT, `${scene.id}.history.json`), JSON.stringify(hist))
  const histPairs = []
  for (const m of hist.messages || []) for (const p of m.parts || []) {
    if (p.type === "tool") histPairs.push([`hist.tool.input:${p.tool}`, p.state?.input], [`hist.tool.error:${p.tool}`, typeof p.state?.error === "string" ? p.state.error : p.state?.error?.message])
    else if (typeof p.text === "string") histPairs.push([`hist.${m.info?.role}.${p.type}`, p.text])
  }
  const histReasoningHits = leakHits(histPairs.filter(([w]) => /\.reasoning$/.test(w)))
  const histHits = leakHits(histPairs.filter(([w]) => !/\.reasoning$/.test(w)))
  // 人声整歌断言（2026-10-31 回退 bug：yue2_unreachable 未回落 → 器乐版＋TTS 念白冒充演唱）。
  const music = await musicGenFacts(sid).catch((e) => ({ error: String(e?.message || e), calls: [], tts: [] }))
  const gens = (music.calls || []).filter((c) => !c.probe)
  const vocalOk = gens.find((c) => c.ok === true && c.has_lyrics && !c.degraded)
  const unreachableIdx = gens.findIndex((c) => c.error_code === "yue2_unreachable")
  if (music.error) fail(reasons, `${scene.id} 取 music_gen 记录失败：${music.error}`)
  if (!vocalOk) fail(reasons, `${scene.id} 没有带歌词的成功 music_gen（${gens.map((c) => `${c.ok ? "ok" : c.error_code || "fail"}${c.has_lyrics ? "+词" : "+器乐"}`).join("，") || "无调用"}）`)
  if (unreachableIdx >= 0 && !gens.slice(unreachableIdx + 1).some((c) => c.ok === true && c.has_lyrics && c.fallback_from)) {
    fail(reasons, `${scene.id} 出现 yue2_unreachable 且其后没有成功回落`)
  }
  if ((music.tts || []).length) fail(reasons, `${scene.id} 调用了 audio_first_timeline ${music.tts.length} 次（TTS 冒充演唱）`)
  if (log.videoSubmit) fail(reasons, `${scene.id} 出现视频提交（无确认卡）：${log.videoSubmit.args.slice(0, 80)}`)
  // 画布投影验收（第 1 刀）：成功的音乐/出图都要落成画布结果节点；音频节点不许转圈；被拒的调用不留节点。
  const canvas = canvasResultNodes(sse.frames)
  const audioOk = canvas.filter((n) => n.type === "audio" && n.status === "success" && /^https?:\/\//.test(n.content))
  if (gens.some((c) => c.ok === true) && audioOk.length < gens.filter((c) => c.ok === true).length) {
    fail(reasons, `${scene.id} 成功 music_gen ${gens.filter((c) => c.ok === true).length} 次，画布成功音频节点只有 ${audioOk.length}`)
  }
  const audioStuck = canvas.filter((n) => n.type === "audio" && n.status === "loading")
  if (audioStuck.length) fail(reasons, `${scene.id} 画布音频节点卡在生成中：${audioStuck.map((n) => n.id).join(",")}`)
  const unprojected = imageUrls.filter((u) => u && !canvas.some((n) => n.status === "success" && n.content === u))
  if (unprojected.length) fail(reasons, `${scene.id} ${unprojected.length} 张出图没投影到画布结果节点`)
  const rejectedLeft = canvas.filter((n) => /reject|declin/i.test(String(n.code || "")))
  if (rejectedLeft.length) fail(reasons, `${scene.id} 被拒的调用仍留在画布：${rejectedLeft.map((n) => n.id).join(",")}`)
  if (sseHits.length) fail(reasons, `${scene.id} SSE 用户可见字段命中 ${sseHits.length}`)
  if (histHits.length) fail(reasons, `${scene.id} 历史端点命中 ${histHits.length}`)
  return { sid, music, canvas, elapsed_s: Math.round((Date.now() - t0) / 1000), spent, ...log, imageUrls, sseHits, histHits, reasoningHits: reasoningHits.length, histReasoningHits: histReasoningHits.length, history_http: hres.status, eventCounts: names.reduce((a, n) => ((a[n] = (a[n] || 0) + 1), a), {}) }
}

// 长期可改场景（2026-11-02）：先给模糊要求，再只改一层。
// 断言只看会话席位落盘（userRevisions/pinnedConstraints/originalUserPrompt）和第二回合子代理真实送出的
// image_generate 提示词，不看模型自述「已保留」。生成在子代理里、常在 turn.done 之后才过确认卡，
// 所以每个花钱回合结束后继续代答确认卡，直到该回合之后的生成真正提交。
async function revisionFacts(sessionId, sinceMs = 0) {
  const code = `
import json, sqlite3
sid = ${JSON.stringify(sessionId)}
since = ${Number(sinceMs) || 0}
db = sqlite3.connect("file:/opt/agent-harness/state/sessions.db?mode=ro", uri=True)
row = db.execute("SELECT data FROM sessions WHERE id=?", (sid,)).fetchone()
d = json.loads(row[0]) if row else {}
recs = db.execute("SELECT producer_oc, created_at FROM generation_receipts WHERE parent_gw=?", (sid,)).fetchall()
oc = sqlite3.connect("file:/opt/agent-harness/workspace/.local/share/opencode/opencode.db?mode=ro", uri=True)
prompts = []
for prod in sorted({r[0] for r in recs if r[1] >= since}):
    for (raw,) in oc.execute("SELECT data FROM part WHERE session_id=? AND time_created>=? AND data LIKE '%\\"tool\\":\\"image_generate\\"%' ORDER BY time_created", (prod, since)):
        j = json.loads(raw)
        prompts.append(str(((j.get("state") or {}).get("input") or {}).get("prompt") or ""))
print(json.dumps({"original": d.get("originalUserPrompt"), "pinned": d.get("pinnedConstraints"), "revisions": d.get("userRevisions"), "receipts": len(recs), "receipts_since": sum(1 for r in recs if r[1] >= since), "prompts": prompts}, ensure_ascii=False))
`
  const out = await sshPy(code)
  return JSON.parse(out.trim().split("\n").pop())
}

// turn.done 之后子代理才来的确认卡/问题卡：按同一预算继续代答，直到这一回合的生成提交或超时。
async function drainAfterTurn(sid, sse, from, sinceMs, content, budget, ms = 8 * 60 * 1000) {
  let spent = 0, facts = null
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    for (let i = from; i < sse.frames.length; i++) {
      const frame = sse.frames[i]
      if (frame.handled) continue
      const { ev, obj } = parseFrame(frame.raw)
      const rid = obj?.request_id ?? obj?.id
      if (ev === "confirm.request" && rid) {
        frame.handled = true
        const amount = Number(obj?.amount_coins ?? 0)
        const allow = amount > 0 && spent + amount <= budget
        await fetch(`${BASE}/sessions/${sid}/confirm`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, approved: allow }) }).catch(() => null)
        if (allow) spent += amount
      }
      if (ev === "question.request" && rid) {
        frame.handled = true
        const picked = answersFor(Array.isArray(obj?.questions) ? obj.questions : [{}], content, { spend: true, maxCoins: budget - spent })
        await fetch(`${BASE}/sessions/${sid}/question`, { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ request_id: rid, answers: picked.answers }) }).catch(() => null)
      }
    }
    facts = await revisionFacts(sid, sinceMs).catch(() => facts)
    if (facts?.prompts?.length) break
    await sleep(5000)
  }
  return { spent, facts }
}

async function sceneLayerRevision(scene, reasons) {
  if (scene.spend && NO_SPEND) return { skipped: true }
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turns = []
  for (const [i, content] of scene.turns.entries()) {
    const from = sse.frames.length
    const since = Date.now() - 5000
    const turn = await runTurn(sid, content, { sse, spend: !!scene.spend, maxCoins: scene.max_coins || 0 })
    const row = { i, since, reply: turn.reply.slice(0, 1500), names: [...new Set(turn.names)], approved: turn.approved, approvedCoins: turn.approvedCoins, picks: turn.picks }
    if (scene.spend) {
      const left = Math.max(0, (scene.max_coins || 0) - (turn.approvedCoins || 0))
      const drained = await drainAfterTurn(sid, sse, from, since, content, left)
      row.lateSpent = drained.spent
      row.prompts = (drained.facts?.prompts || []).map((s) => s.slice(0, 1200))
      if (!row.prompts.length) fail(reasons, `${scene.id} 第 ${i + 1} 回合之后没有真正提交 image_generate`)
    }
    turns.push(row)
    if (!turn.done && !turn.mediaDone) fail(reasons, `${scene.id} 第 ${i + 1} 回合没有结束${sseNote(sse)}`)
    if (!scene.spend && turn.mediaDone) fail(reasons, `${scene.id} 不花钱的场景出现了成片事件`)
  }
  const facts = await revisionFacts(sid)
  if (!String(facts.original || "").includes(scene.turns[0].slice(0, 12))) fail(reasons, `${scene.id} originalUserPrompt 不是第一句原话`)
  if (typeof facts.pinned !== "string") fail(reasons, `${scene.id} pinnedConstraints 没有落盘`)
  const revs = Array.isArray(facts.revisions) ? facts.revisions : []
  for (const content of scene.turns.slice(1)) {
    if (!revs.some((r) => r.includes(content.slice(0, 12)))) fail(reasons, `${scene.id} 后续修订没有进 userRevisions：${content.slice(0, 20)}`)
  }
  const last = turns[turns.length - 1]
  // 不花钱的长对话没有 image_generate，未点名的层改看第 2 轮起的全部回复（人物/关系不能被冲掉）
  const lastGen = scene.spend ? (last.prompts || []).join("\n") : turns.slice(1).map((t) => t.reply).join("\n")
  for (const keep of scene.keep_layers || []) {
    if (!new RegExp(keep, "i").test(lastGen)) fail(reasons, `${scene.id} 后续回合丢了未点名的层「${keep}」`)
  }
  // 人物名不崩：首个点出角色名的回复里的「名字」，最后一轮回复或 pinned 里至少还得有一个
  if (scene.keep_names) {
    const nameRe = /(?:主角|女主|角色|人物)[A-Z一二甲乙ＡＢ]?\s*[：:「“]\s*([\u4e00-\u9fa5]{2,4}|[A-Z][a-z]+)/g
    const named = turns.map((t) => [...t.reply.matchAll(nameRe)].map((m) => m[1]))
    const first = named.find((n) => n.length) || []
    row0: {
      if (!first.length) break row0
      const tail = turns.slice(named.indexOf(first) + 1).map((t) => t.reply).join("\n") + String(facts.pinned || "")
      if (!first.some((n) => tail.includes(n))) fail(reasons, `${scene.id} 人物崩了：早先的角色名 ${first.join("/")} 在后续回合全部消失`)
    }
    turns.namesSeen = first
  }
  for (const want of scene.changed_layer || []) {
    if (!new RegExp(want, "i").test(lastGen + last.reply)) fail(reasons, `${scene.id} 点名要改的层「${want}」没体现`)
  }
  archive(path.join(OUT, `${scene.id}.sse`), sse.frames.map((f) => f.raw).join("\n\n"))
  await sse.stop()
  return { sid, turns, names: turns.namesSeen, reconnects: sse.reconnects, facts: { ...facts, prompts: facts.prompts.length } }
}

async function sceneViewerGate(scene, reasons) {
  // 赏阅交付闸（2026-11-04）：同一会话先出图再配 10 秒轻音乐，两句分别限额；取 image.done / audio.done 的 URL 给真浏览器截图用。
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const t1 = await runTurn(sid, scene.turns[0], { sse, spend: true, maxCoins: scene.max_coins })
  for (let i = 0; i < 60 && !eventNames(sse.frames, 0).includes("image.done") && !eventNames(sse.frames, 0).includes("image.failed"); i++) await sleep(3000)
  if (!eventNames(sse.frames, 0).includes("image.done")) fail(reasons, `${scene.id} 第 1 句没有 image.done${sseNote(sse)}`)
  const mark = sse.frames.length
  const t2 = await runTurn(sid, scene.turns[1], { sse, spend: true, maxCoins: scene.max_coins_music })
  for (let i = 0; i < 100 && !eventNames(sse.frames, mark).includes("audio.done") && !eventNames(sse.frames, mark).includes("audio.failed"); i++) await sleep(3000)
  const names2 = eventNames(sse.frames, mark)
  if (!names2.includes("audio.done")) fail(reasons, `${scene.id} 第 2 句没有 audio.done${sseNote(sse)}；事件：${[...new Set(names2)].slice(0, 20).join(",")}`)
  if (/blender|渠道.{0,6}不可用|全部不可用/i.test(t1.reply + t2.reply)) fail(reasons, `${scene.id} 回复里出现降级话术`)
  const media = sse.frames.map((f) => parseFrame(f.raw)).filter((x) => x.ev === "image.done" || x.ev === "audio.done").map((x) => ({ ev: x.ev, obj: x.obj }))
  archive(path.join(OUT, `${scene.id}.sse`), sse.frames.map((f) => f.raw).join("\n\n"))
  const facts = await sessionFacts(sid)
  await sse.stop()
  return { sid, approved: [t1.approved, t2.approved], maxQuoted: [t1.maxQuoted, t2.maxQuoted], receipts: facts.receipts, seat: facts.seat, media, reply1: t1.reply.slice(0, 300), reply2: t2.reply.slice(0, 300) }
}

async function sceneAlbumStart(scene, reasons) {
  // 用户 2026-11-20 截图：「做一个周杰伦风格的专辑」先出计划卡，随后卡在「重试中 (1/10)」。
  // 断言：本回合能走到 turn.done、有正文、整条 SSE 里没有重试/上游错误帧。
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: false, maxCoins: 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  if ((turn.reply || "").length < 20) fail(reasons, `${scene.id} 回合没有正文（${(turn.reply || "").length} 字）`)
  const bad = sse.frames.filter((f) => /session\.error|"retry|重试中|upstream error/i.test(f.raw || "")).length
  if (bad > 0) fail(reasons, `${scene.id} SSE 里有 ${bad} 帧重试/上游错误`)
  archive(path.join(OUT, `${scene.id}.sse`), sse.frames.map((f) => f.raw).join("\n\n"))
  await sse.stop()
  return { sid, reply_chars: (turn.reply || "").length, retryFrames: bad, mediaDone: turn.mediaDone, reply: (turn.reply || "").slice(0, 300) }
}

// Linkii 号池真会话：原话驱动 agent 调 model3d_generate / music_gen，断言工具真出了结果，
// 并从 opencode 工具回执取实际用的 Linkii 账号（linkii_account；单账号时无此字段）。
async function sceneLinkiiTool(scene, reasons) {
  const sid = await createSession(`human-e2e-${scene.id}`)
  const sse = await attach(sid)
  const turn = await runTurn(sid, scene.turns[0], { sse, spend: scene.spend === true, maxCoins: scene.max_coins ?? 0 })
  if (!turn.done) fail(reasons, `${scene.id} 没有 turn.done${sseNote(sse)}`)
  const is3d = /hunyuan3d/.test(scene.id)
  const code = `
import json, sqlite3
sid = ${JSON.stringify(sid)}
db = sqlite3.connect("file:/opt/agent-harness/workspace/.local/share/opencode/opencode.db?mode=ro", uri=True)
gw = sqlite3.connect("file:/opt/agent-harness/state/sessions.db?mode=ro", uri=True)
row = gw.execute("SELECT data FROM sessions WHERE id=?", (sid,)).fetchone()
d = json.loads(row[0]) if row else {}
ids = {d.get("opencodeSessionId")} - {None}
ids |= {r[0] for r in gw.execute("SELECT producer_oc FROM generation_receipts WHERE parent_gw=?", (sid,)).fetchall()}
for oid in list(ids):
    ids |= {r[0] for r in db.execute("SELECT id FROM session WHERE parent_id=?", (oid,)).fetchall()}
rows = []
for oid in ids:
    rows += db.execute("SELECT data FROM part WHERE session_id=? ORDER BY time_created", (oid,)).fetchall()
out = []
for (raw,) in rows:
    try: d = json.loads(raw)
    except Exception: continue
    if d.get("type") == "tool" and d.get("tool") in ("model3d_generate", "music_gen"):
        st = d.get("state") or {}
        out.append({"tool": d["tool"], "status": st.get("status"), "output": str(st.get("output"))[:1500]})
print(json.dumps(out, ensure_ascii=False))
`
  let tools = []
  try { tools = JSON.parse((await sshPy(code)).trim().split("\n").pop()) } catch (e) { fail(reasons, `${scene.id} 读不到工具回执：${e.message}`) }
  const hit = tools.filter((t) => t.status === "completed" && (is3d ? t.tool === "model3d_generate" : t.tool === "music_gen"))
  if (!hit.length) fail(reasons, `${scene.id} 没有 completed 的 ${is3d ? "model3d_generate" : "music_gen"} 工具回执（${JSON.stringify(tools).slice(0, 300)}）`)
  const account = hit.map((t) => (t.output.match(/linkii_account["':\s]+([A-Za-z0-9_]+)/) || [])[1]).find(Boolean) || null
  const media = hit.some((t) => (is3d ? /glb/i : /https?:\/\/\S+\.(mp3|wav|m4a)|audio/i).test(t.output))
  if (hit.length && !media) fail(reasons, `${scene.id} 回执里没有 ${is3d ? "glb" : "音频"} 产物`)
  await sse.stop()
  return { sid, tools: tools.map((t) => ({ tool: t.tool, status: t.status })), linkii_account: account, reply_chars: turn.reply.length }
}

const runners = {
  "library-manager-readonly-20261127": sceneAlbumStart,
  "album-jay-style": sceneAlbumStart,
  "viewer-gate-image-then-music": sceneViewerGate,
  "layer-revision-still": sceneLayerRevision,
  "layer-revision-mv-text": sceneLayerRevision,
  "long-revision-yuri-3turn": sceneLayerRevision,
  "mv-keyframes-no-video": sceneMvKeyframes,
  "mv-vocal-song": sceneMvVocalSong,
  "image-first-try": sceneImage,
  "quote-before-generate": sceneQuote,
  "same-turn-text": sceneText,
  "timeline-v2-edit-20261129": sceneTimelineV2,
  "timeline-v2-user-video-20261129": sceneTimelineUserVideo,
  "generate-then-receipt": sceneGenerate,
  "native-audio-listen": sceneNativeAudio,
  "music-critic-listen": sceneMusicCriticListen,
  "native-audio-mv-highlight": sceneNativeAudioMv,
  "default-video-seedance25-720p": sceneDefaultVideo,
  "deliver-link-plain": sceneLinkPlain,
  "memory-visible-note": sceneMemoryVisible,
  "linkii-hunyuan3d-cabin-20261123": sceneLinkiiTool,
  "linkii-minimax-vocal-20261123": sceneLinkiiTool,
  "linkii-music-models-20261123": sceneLinkiiTool,
}

const selected = corpus.scenes.filter((scene) => !ONLY.size || ONLY.has(scene.id))
const results = await Promise.all(selected.map(async (scene) => {
  const reasons = []
  let detail = null
  try {
    detail = await runners[scene.id](scene, reasons)
  } catch (e) {
    reasons.push(String(e?.message || e))
  }
  const row = { id: scene.id, pass: reasons.length === 0, reasons, detail }
  archive(path.join(OUT, `${scene.id}.json`), JSON.stringify(row, null, 2))
  console.log(`${row.pass ? "PASS" : "FAIL"} ${scene.id}${reasons.length ? " " + reasons.join("；") : ""}`)
  return row
}))

const summary = { out: OUT, pass: results.every((r) => r.pass), results: results.map(({ id, pass, reasons }) => ({ id, pass, reasons })) }
archive(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2))
console.log(summary.pass ? `PASS ${OUT}` : `FAIL ${OUT}`)
process.exit(summary.pass ? 0 : 1)
