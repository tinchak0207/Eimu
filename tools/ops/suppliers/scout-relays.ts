// 全网扫 new-api / one-api 系中转站，抓公开价目，按模型比价。只打唯读公开端点（/api/status、/api/pricing），不登录、不下单、不花钱。
//
// 用法：
//   npx tsx tools/ops/suppliers/scout-relays.ts discover [--days 30] [--pages 5] [--seeds seeds.txt] [--crawl]
//   npx tsx tools/ops/suppliers/scout-relays.ts rank <模型正则> [--kind video|image|text] [--top 20]
//   npx tsx tools/ops/suppliers/scout-relays.ts rank seedance --unit second
//
// 发现源（都不要 key 除非注明）：
//   urlscan.io      页面标题指纹（New API / One API / VoAPI / Veloera …）+ 近 N 天新扫到的域名；URLSCAN_API_KEY 可选，提高限额
//   --seeds 文件     每行一个域名或 URL（论坛帖、导航站、友链页里复制出来的）；加 --crawl 会抓这些页面里的外链继续验
//   FOFA            FOFA_EMAIL + FOFA_KEY 存在时追加：title="New API" 之类（需自备 key）
//   Shodan          SHODAN_KEY 存在时追加 http.title:"New API"
// 验证：GET /api/status 有 data.system_name/version 且 GET /api/pricing 有 data[] ＝ 真站，写入库。
// 库：.local/state/relay-scout/sites.json（已 gitignore 的 .local 下）。重跑只复验、不重复。
//
// 价格口径：new-api 余额以 USD 计价，站点充值汇率 status.price（¥/USD）。¥ = USD × price。
//   tiered_expr：billing_expr 里 u("video_seconds"|"video_count"|"image_count"|…) * 系数（USD/单位）
//   quota_type=1：model_price（USD/次）
//   quota_type=0：model_ratio*2 = USD/1M 输入 tokens；completion_ratio 乘出输出价
// 最终取 enable_groups 里最低的 group_ratio。

import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, renameSync } from "node:fs";
import dns from "node:dns";
import http2 from "node:http2";
import tls from "node:tls";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const DB_PATH = process.env.RELAY_SCOUT_DB ?? join(ROOT, ".local/state/relay-scout/sites.json");
const UA = "Mozilla/5.0 (compatible; relay-scout/1.0)";

type Offer = {
  model: string;
  kind: string;
  unit: string; // second | video | image | call | 1M_in
  usd: number;
  cny: number; // 已乘 group_ratio 与站点汇率
  outCny?: number; // 仅 token 计价：输出 ¥/1M
  note: string;
  groups: string[];
  grp?: string; // 计价所用分组；非 default 时展示
  conf?: "ok" | "est" | "suspect" | "free"; // est=由 token 价按 720p≈21600 tok/s 估算；suspect=占位价/公益倍率，默认不参与排名
};
type Site = {
  origin: string;
  name: string;
  version: string;
  rate: number; // ¥/USD（取站点充值汇率 status.price）
  usdRate?: number; // status.usd_exchange_rate
  disp?: string; // status.quota_display_type
  register: boolean;
  firstSeen: string;
  lastOk: string;
  fails: number;
  source: string;
  sources?: string[]; // 所有独立浮现过它的来源，coverage 估总数用
  offers: Offer[];
};
type Db = Record<string, Site>;

const loadDb = (): Db => (existsSync(DB_PATH) ? JSON.parse(readFileSync(DB_PATH, "utf8")) : {});
// 多个进程（sweep 与 discover）可能同时写库：写前先并入盘上的版本（同站取 lastOk 较新者），再原子替换，避免互相覆盖丢站
const saveDb = (db: Db) => {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  if (existsSync(DB_PATH)) {
    try {
      const disk: Db = JSON.parse(readFileSync(DB_PATH, "utf8"));
      for (const [o, s] of Object.entries(disk)) if (!db[o] || (s.lastOk ?? "") > (db[o].lastOk ?? "")) db[o] = s;
    } catch {}
  }
  const tmp = `${DB_PATH}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 1));
  renameSync(tmp, DB_PATH);
};

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? "true" : def;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function get(url: string, ms = 12000): Promise<Response | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json,text/html,*/*" }, signal: AbortSignal.timeout(ms), redirect: "follow" });
    return r;
  } catch {
    return null;
  }
}
async function getJson(url: string): Promise<any | null> {
  const r = await get(url);
  if (!r || !r.ok) return null;
  const t = await r.text();
  if (!t.trimStart().startsWith("{")) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        await fn(items[k], k);
      }
    }),
  );
}

// ---------- 发现 ----------

// urlscan 查询表。2026-12-08 实测：中文标题出货率最高（"AI中转|API中转|中转站" 11/86、"公益站" 4/13），
// crt.sh 通配查询 502、DDG html 空结果、Bing 无真站，所以主力是 urlscan 的短窗口反复查。
const T = (...xs: string[]) => xs.map((x) => `page.title:"${x}"`).join(" OR ");
const QUERIES: { name: string; q: string }[] = [
  { name: "new-api 默认标题", q: T("New API", "One API", "VoAPI", "Veloera", "Done Hub", "AnyRouter") },
  { name: "中转", q: T("AI中转", "API中转", "中转站", "API 中转", "AI 中转") },
  { name: "公益站", q: T("公益站", "公益API", "公益 API") },
  { name: "大模型", q: T("大模型", "大模型 API", "大模型API") },
  { name: "算力", q: T("算力", "AI算力") },
  { name: "AI+API", q: `page.title:"AI" AND page.title:"API"` },
  { name: "网关", q: T("AI 网关", "AI网关", "API 网关", "API Gateway", "AI Gateway") },
  { name: "Gemini", q: T("Gemini") },
  { name: "聚合", q: T("聚合", "AI 聚合", "API 聚合") },
];

function toOrigin(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!u.hostname.includes(".")) return null;
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return null;
  }
}

async function fromUrlscan(days: number, pages: number): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const key = process.env.URLSCAN_API_KEY;
  for (const { name, q: body } of QUERIES) {
    const set = new Set<string>();
    out.set(name, set);
    let after = "";
    for (let p = 0; p < pages; p++) {
      const q = encodeURIComponent(`(${body}) AND date:>now-${days}d`);
      const r = await fetch(`https://urlscan.io/api/v1/search/?q=${q}&size=100${after ? `&search_after=${after}` : ""}`, {
        headers: key ? { "API-Key": key, "user-agent": UA } : { "user-agent": UA },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!r || !r.ok) break;
      const d: any = await r.json();
      for (const it of d.results ?? []) {
        const o = toOrigin(it.page?.domain ?? "");
        if (o && !/^https?:\/\/(\d+\.){3}\d+/.test(o)) set.add(o);
      }
      const last = d.results?.[d.results.length - 1];
      if (!d.has_more || !last?.sort) break;
      after = encodeURIComponent(last.sort.join(","));
      await new Promise((r) => setTimeout(r, 1200)); // 匿名限额友好
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return out;
}

async function fromFofa(): Promise<Set<string>> {
  const out = new Set<string>();
  const { FOFA_EMAIL: e, FOFA_KEY: k } = process.env;
  if (!e || !k) return out;
  for (const q of ['title="New API"', 'title="One API"', 'body="Powered by New API"']) {
    const r = await getJson(`https://fofa.info/api/v1/search/all?email=${e}&key=${k}&qbase64=${Buffer.from(q).toString("base64")}&fields=host&size=1000`);
    for (const row of r?.results ?? []) {
      const o = toOrigin(Array.isArray(row) ? row[0] : row);
      if (o) out.add(o);
    }
  }
  return out;
}

async function fromShodan(): Promise<Set<string>> {
  const out = new Set<string>();
  const k = process.env.SHODAN_KEY;
  if (!k) return out;
  const r = await getJson(`https://api.shodan.io/shodan/host/search?key=${k}&query=${encodeURIComponent('http.title:"New API"')}`);
  for (const m of r?.matches ?? []) for (const h of m.hostnames ?? []) { const o = toOrigin(h); if (o) out.add(o); }
  return out;
}

async function fromSeeds(file: string, crawl: boolean): Promise<Set<string>> {
  const out = new Set<string>();
  const lines = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  for (const l of lines) { const o = toOrigin(l.split(/\s/)[0]); if (o) out.add(o); }
  if (crawl) {
    // 种子页是论坛帖/导航站/友链页：把页面里的外链全收进来，交给验证环节筛真站
    await pool(lines.filter((l) => /^https?:\/\//.test(l)), 6, async (u) => {
      const r = await get(u, 20000);
      const t = r?.ok ? await r.text() : "";
      for (const m of t.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?/gi)) { const o = toOrigin(m[0]); if (o) out.add(o); }
    });
  }
  return out;
}

const URL_RE = /https?:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?::\d+)?/gi;
const NOISE = /(github|githubusercontent|google|cloudflare|openai\.com|anthropic|microsoft|apple\.com|w3\.org|npmjs|jsdelivr|unpkg|cdnjs|gstatic|googleapis|t\.me|telegram|discord|youtube|twitter|x\.com|weixin|qq\.com|baidu|bilibili|zhihu|linux\.do|docker|reactjs|wikipedia|creativecommons|shields\.io|fontawesome|bootstrapcdn|sentry|stripe|paypal|alipay)/i;
const harvest = (text: string, into: Set<string>) => {
  for (const m of text.matchAll(URL_RE)) {
    if (NOISE.test(m[0])) continue;
    const o = toOrigin(m[0]);
    if (o) into.add(o);
  }
};

// GitHub 上的中转站导航/清单仓库 README 里一把抓
async function fromGithubLists(): Promise<Set<string>> {
  const out = new Set<string>();
  const h: Record<string, string> = { "user-agent": UA, accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) h.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  for (const q of ["中转站 api 导航", "api 中转站 列表", "new-api 公益站", "awesome relay api llm 中转", "大模型 中转站 价格 对比"]) {
    const r = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=updated&per_page=20`, { headers: h, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!r?.ok) continue;
    for (const repo of ((await r.json()) as any).items ?? []) {
      const rd = await fetch(`https://api.github.com/repos/${repo.full_name}/readme`, { headers: { ...h, accept: "application/vnd.github.raw" }, signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (rd?.ok) harvest(await rd.text(), out);
    }
  }
  return out;
}

// 滚雪球：已验证站点的首页、公告、页脚、FAQ、友链里的外链，同行爱互相挂链接
async function snowball(db: Db): Promise<Set<string>> {
  const out = new Set<string>();
  await pool(Object.keys(db), 16, async (origin) => {
    const st = await getJson(`${origin}/api/status`);
    if (st?.data) harvest(JSON.stringify(st.data), out);
    const r = await get(origin, 10000);
    if (r?.ok) harvest((await r.text()).slice(0, 400_000), out);
  });
  return out;
}

// ---------- 验证 + 价目解析 ----------

// 分组：用户在令牌里可选的是 usable_group；取 enable_groups ∩ usable_group 中倍率最低且 >0 的（0 倍＝free 池，另标）。有 default 就用 default。
function pickGroup(m: any, pr: any): { ratio: number; grp: string } {
  const gr: Record<string, number> = pr.group_ratio ?? {};
  const usable = pr.usable_group && typeof pr.usable_group === "object" ? Object.keys(pr.usable_group) : [];
  const eg: string[] = m.enable_groups ?? [];
  let cand = usable.length ? eg.filter((g) => usable.includes(g)) : eg;
  if (!cand.length) cand = eg;
  if (cand.includes("default")) return { ratio: gr.default ?? 1, grp: "default" };
  if (!cand.length) return { ratio: 1, grp: "" };
  const pos = cand.filter((g) => (gr[g] ?? 1) > 0);
  const use = pos.length ? pos : cand;
  const best = use.reduce((a, b) => ((gr[a] ?? 1) <= (gr[b] ?? 1) ? a : b), use[0]);
  return { ratio: gr[best] ?? 1, grp: best };
}

const UNIT_MAP: Record<string, string> = { video_seconds: "second", seconds: "second", video_count: "video", image_count: "image", count: "call" };
const TOK_PER_SEC: Record<string, number> = { "480": 9600, "720": 21600, "1080": 48600 }; // w*h*24fps/1024，粗估

/** 解析 new-api 的 billing_expr（tiered_expr）。返回 USD 口径（未乘 group 倍率）。 */
function parseExpr(expr: string): { unit: string; usd: number; outUsd?: number; est?: boolean; tokPerS?: number } | null {
  // a) u("seconds"|"video_count"|…) * N
  // 系数为 0 的项（如 `seconds*0 + video_count*5` 的 seconds*0）是「该维度不计费」，不是免费，必须跳过
  const us = [...expr.matchAll(/u\("(\w+)"\)\s*\*\s*([\d.]+)(?!\s*\/\s*1000000)/g)].filter((x) => UNIT_MAP[x[1]] && Number(x[2]) > 0);
  if (us.length) return { unit: UNIT_MAP[us[0][1]], usd: Number(us[0][2]) };
  // b) u("tokens") * A / 1000000 [/ 汇率]：A 为每百万 token 价（USD；若带 /7.3 则 A 是人民币）
  const tiers = [...expr.matchAll(/tier\("([^"]*)",\s*u\("tokens"\)\s*\*\s*([\d.]+)\s*\/\s*1000000(?:\s*\/\s*([\d.]+))?\)/g)];
  if (tiers.length) {
    // 取「无视频输入」里 720 档（没有就取第一档）
    const pick = tiers.find((t) => /720/.test(t[1]) && /none|no_video/.test(t[1])) ?? tiers.find((t) => /none|no_video/.test(t[1])) ?? tiers[0];
    const usdPerM = Number(pick[2]) / (pick[3] ? Number(pick[3]) : 1);
    const res = /1080/.test(pick[1]) ? "1080" : /480/.test(pick[1]) && !/720/.test(pick[1]) ? "480" : "720";
    return { unit: "1M_tok", usd: usdPerM, est: true, tokPerS: TOK_PER_SEC[res] };
  }
  // c) p * A + c * B（A、B 为 USD/百万 token）；多档（峰谷）取最贵档，保守
  const ins = [...expr.matchAll(/\bp\s*\*\s*([\d.]+)/g)].map((x) => Number(x[1]));
  const outs = [...expr.matchAll(/\bc\s*\*\s*([\d.]+)/g)].map((x) => Number(x[1]));
  if (ins.length) return { unit: "1M_in", usd: Math.max(...ins), outUsd: outs.length ? Math.max(...outs) : undefined };
  return null;
}

function parseOffers(pr: any, rate: number): Offer[] {
  const offers: Offer[] = [];
  for (const m of pr.data ?? []) {
    const { ratio: gr, grp } = pickGroup(m, pr);
    const kind = m.display_category || (m.supported_endpoint_types ?? []).join(",") || "text";
    const base = { model: String(m.model_name), kind: String(kind), groups: m.enable_groups ?? [], grp, note: String(m.description ?? "").slice(0, 60) };
    const isVideo = /video/i.test(String(kind) + (m.supported_endpoint_types ?? []).join(","));
    let o: Offer | null = null;
    const pe = m.billing_mode === "tiered_expr" && typeof m.billing_expr === "string" ? parseExpr(m.billing_expr) : null;
    if (pe) {
      const usd = pe.usd * gr;
      if (pe.unit === "1M_tok" && pe.tokPerS) {
        const cny = usd * rate * (pe.tokPerS / 1e6); // ¥/s 估算
        o = { ...base, unit: "second", usd: usd * (pe.tokPerS / 1e6), cny, conf: "est" };
      } else o = { ...base, unit: pe.unit, usd, cny: usd * rate, outCny: pe.outUsd ? pe.outUsd * gr * rate : undefined, conf: "ok" };
    } else if (m.quota_type === 1 && m.model_price > 0) {
      const usd = m.model_price * gr;
      o = { ...base, unit: "call", usd, cny: usd * rate, conf: "ok" };
    } else if (m.model_ratio > 0 && m.billing_mode !== "tiered_expr") {
      const usd = m.model_ratio * 2 * gr;
      o = { ...base, unit: "1M_in", usd, cny: usd * rate, outCny: usd * (m.completion_ratio ?? 1) * rate, conf: "ok" };
    }
    if (!o) continue;
    // 占位/特殊倍率：视频按次价低得离谱（实际按 token 结算）、公益/free 分组倍率 <0.02
    if (isVideo && o.unit === "call" && o.cny < 0.5) o.conf = "suspect";
    if (gr === 0) o.conf = "free"; // 分组倍率 0＝免费池（常有额度/限速），单列
    else if (gr < 0.02) o.conf = "suspect";
    if (o.unit === "1M_in" && o.cny < 0.02) o.conf = "suspect"; // :free / 自用站占位（实测 spirit666 的 p*0.001+c*0.001）；真实最低价约 ¥0.05
    offers.push(o);
  }
  return offers;
}

async function verify(origin: string, source: string, prev?: Site): Promise<Site | null> {
  const st = await getJson(`${origin}/api/status`);
  const d = st?.data;
  if (!d || !(d.system_name !== undefined || d.version !== undefined) || d.quota_per_unit === undefined) return null; // 不是 new-api 系
  const pr = await getJson(`${origin}/api/pricing`);
  if (!pr || !Array.isArray(pr.data)) return null;
  const rate = Number(d.price) > 0 ? Number(d.price) : Number(d.usd_exchange_rate) || 7.3;
  const now = new Date().toISOString();
  return {
    origin,
    name: String(d.system_name ?? ""),
    version: String(d.version ?? ""),
    rate,
    usdRate: Number(d.usd_exchange_rate) || undefined,
    disp: String(d.quota_display_type ?? ""),
    register: d.register_enabled !== false,
    firstSeen: prev?.firstSeen ?? now,
    lastOk: now,
    fails: 0,
    source: prev?.source ?? source,
    offers: parseOffers(pr, rate),
  };
}

async function discover() {
  const db = loadDb();
  const days = Number(arg("days", "30"));
  const pages = Number(arg("pages", "5"));
  const seeds = arg("seeds");
  const found = new Map<string, Set<string>>();
  const add = (s: Set<string>, src: string) => { for (const o of s) (found.get(o) ?? found.set(o, new Set()).get(o)!).add(src); };

  const known = new Set(Object.keys(db));
  const byQuery = await fromUrlscan(days, pages);
  for (const set of byQuery.values()) add(set, "urlscan");
  add(await fromFofa(), "fofa");
  add(await fromShodan(), "shodan");
  add(await fromGithubLists(), "github");
  if (seeds) add(await fromSeeds(seeds, flag("crawl")), "seed");
  for (const o of Object.keys(db)) if (!found.has(o)) found.set(o, new Set()); // 老站复验（不计入来源）

  console.error(`候选 ${found.size}（库内已有 ${Object.keys(db).length}）`);
  let ok = 0, fresh = 0;
  await pool([...found], 24, async ([origin, srcs]) => {
    const s = await verify(origin, [...srcs][0] ?? "recheck", db[origin]);
    if (s) { if (!db[origin]) fresh++; s.sources = [...new Set([...(db[origin]?.sources ?? [db[origin]?.source].filter(Boolean) as string[]), ...srcs])]; db[origin] = s; ok++; }
    else if (db[origin]) db[origin].fails++;
  });
  // 滚雪球：每一轮把新验证出的站点首页里的外链再验一遍，直到没有新站或达到 --hops
  const hops = Number(arg("hops", "2"));
  const tried = new Set(found.keys());
  for (let h = 0; h < hops; h++) {
    const cand = [...(await snowball(db))].filter((o) => !tried.has(o));
    cand.forEach((o) => tried.add(o));
    console.error(`雪球第 ${h + 1} 跳：新候选 ${cand.length}`);
    let n = 0;
    await pool(cand, 24, async (origin) => {
      const s2 = await verify(origin, "snowball", undefined);
      if (s2) { s2.sources = ["snowball"]; db[origin] = s2; n++; fresh++; ok++; }
    });
    if (!n) break;
  }
  saveDb(db);
  console.error("urlscan 各查询出货率（候选 → 真站 → 其中新站）：");
  for (const [name, set] of byQuery) {
    const real = [...set].filter((o) => db[o]);
    console.error(`  ${name.padEnd(12)} ${String(set.size).padStart(4)} → ${String(real.length).padStart(3)} → ${real.filter((o) => !known.has(o)).length}`);
  }
  console.error(`验证通过 ${ok}，新增 ${fresh}，库共 ${Object.keys(db).length} 站 → ${DB_PATH}`);
}

// ---------- 比价 ----------

function rank() {
  const pat = new RegExp(process.argv[3] ?? ".", "i");
  const kind = arg("kind");
  const unit = arg("unit");
  const top = Number(arg("top", "25"));
  const rows: { cny: number; unit: string; out?: number; model: string; site: string; origin: string; reg: boolean; ver: string; note: string }[] = [];
  for (const s of Object.values(loadDb())) {
    if (s.fails >= 3) continue;
    for (const o of s.offers) {
      if (!pat.test(o.model) && !pat.test(o.note)) continue;
      if (kind && !o.kind.includes(kind)) continue;
      if (unit && o.unit !== unit) continue;
      rows.push({ cny: o.cny, unit: o.unit, out: o.outCny, model: o.model, site: s.name, origin: s.origin, reg: s.register, ver: s.version, note: o.note });
    }
  }
  rows.sort((a, b) => a.cny - b.cny);
  for (const r of rows.slice(0, top)) {
    console.log(`¥${r.cny.toFixed(4).padStart(9)}/${r.unit}${r.out ? ` (out ¥${r.out.toFixed(2)})` : ""}  ${r.model}  ${r.origin}${r.reg ? "" : " [关注册]"}  ${r.note}`);
  }
  console.error(`命中 ${rows.length} 条；同一 unit 才可比，用 --unit second|video|image|call|1M_in 过滤`);
}


// ---------- 全量扫：喂域名清单，逐个探 API 层指纹 ----------
// 为什么要这条路：自定义过前端的站（如 v6k）首页没有 New API 字样、响应头也没有指纹，FOFA/Shodan/Censys 只索引 GET / ，搜不到。
// 指纹只出现在 API 路径上：/api/status 带 x-new-api-version 头；/v1/models 无 key 回 401 {"error":{"type":"new_api_error"}} + x-oneapi-request-id。
// 所以「0 遗留」= 枚举所有注册域名 / 证书域名（ICANN CZDS 区文件、CT 日志、被动 DNS），逐个主动探。清单自备，每行一个域名。
async function fingerprint(host: string): Promise<string | null> {
  // 失败原因分级：不解析/超时＝直接放弃（不再试 http，省一倍时间）；拒绝连接/重置＝443 没开，才退到 http。
  // 死站占连接槽的时间决定吞吐（并发 ÷ 平均耗时），所以这里宁可漏掉「只开 http 且 https 超时」的极少数。
  for (const scheme of ["https", "http"]) {
    const origin = `${scheme}://${host}`;
    let r: Response | null = null;
    let code = "";
    try {
      r = await fetch(`${origin}/api/status`, { headers: { "user-agent": UA, accept: "application/json,text/html,*/*" }, signal: AbortSignal.timeout(Number(arg("fast", "3000"))), redirect: "follow" });
    } catch (e: any) {
      code = String(e?.cause?.code ?? e?.name ?? "");
    }
    if (!r) {
      if (scheme === "https" && /ECONNREFUSED|ECONNRESET|EPIPE|ERR_SSL|EPROTO|CERT/i.test(code)) continue; // 443 没开或握手失败：试 http
      return null; // ENOTFOUND / EAI_AGAIN / 超时 / 其它：放弃
    }
    {
      const final = new URL(r.url || origin).origin; // 跟随跳转后的真身，apex→www 不重复记
      if (r.headers.get("x-new-api-version") || r.headers.get("x-oneapi-request-id")) return final;
      const t = await r.text().catch(() => "");
      if (t.includes('"quota_per_unit"')) return final;
      if (r.status >= 200 && r.status < 500) {
        // 站活着但 /api/status 被屏蔽：再用 /v1/models 的 401 指纹兜底
        const m = await get(`${origin}/v1/models`, 6000);
        const mt = m && m.status === 401 ? await m.text().catch(() => "") : "";
        if (mt.includes("new_api_error") || mt.includes("one_api_error") || m?.headers.get("x-oneapi-request-id")) return final;
        return null;
      }
      return null;
    }
  }
  return null;
}

// ---------- 高速探测引擎（raw）：c-ares 批量 DNS + 原始 TLS，只读响应头 ----------
// 相比 fetch：不走 getaddrinfo 线程池、没有 undici 的每请求开销、不等 body；不解析的域名在 DNS 阶段几十毫秒就丢掉。
const resolver = new dns.Resolver({ timeout: 2000, tries: 2 });
const resolve4 = (h: string) => new Promise<string | null>((res) => resolver.resolve4(h, (e, a) => res(e || !a?.length ? null : a[0])));

type Raw = { alive: boolean; hit: boolean; redirect?: string };

/** 对 ip:443 用 SNI=host 发 GET /api/status；命中 new-api 指纹头立即返回，其余只看响应头就放手。 */
function rawGet(ip: string, host: string, ms: number): Promise<Raw> {
  return new Promise((resolve) => {
    let done = false, buf = "", headerEnd = -1, status = 0, jsonBody = false;
    let timer: NodeJS.Timeout;
    const fin = (v: Raw) => { if (done) return; done = true; clearTimeout(timer); sock.destroy(); resolve(v); };
    const sock = tls.connect({ host: ip, port: 443, servername: host, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] }, () => {
      clearTimeout(hsTimer);
      sock.write(`GET /api/status HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: ${UA}\r\nAccept: application/json\r\nConnection: close\r\n\r\n`);
    });
    timer = setTimeout(() => fin({ alive: headerEnd >= 0, hit: false }), ms);
    // 握手单独限时：不响应的 443 占槽时间决定吞吐，默认 1.5s 内没握手完就放手（总时限 ms 只管已握手的慢站）
    const hsTimer = setTimeout(() => fin({ alive: false, hit: false }), Number(arg("hs", "1500")));
    sock.setEncoding("latin1");
    sock.on("error", () => fin({ alive: headerEnd >= 0, hit: false }));
    sock.on("end", () => fin({ alive: headerEnd >= 0, hit: /"quota_per_unit"/.test(buf) }));
    sock.on("data", (d: string) => {
      buf += d;
      if (headerEnd < 0) {
        headerEnd = buf.indexOf("\r\n\r\n");
        if (headerEnd < 0) { if (buf.length > 16384) fin({ alive: false, hit: false }); return; }
        const head = buf.slice(0, headerEnd).toLowerCase();
        status = Number(head.slice(9, 12)) || 0;
        if (head.includes("\nx-new-api-version:") || head.includes("\nx-oneapi-request-id:")) return fin({ alive: true, hit: true });
        if (status >= 300 && status < 400) {
          const loc = head.match(/\nlocation:\s*(\S+)/)?.[1];
          let redirect: string | undefined;
          try { if (loc && /^https?:\/\//.test(loc)) { const h2 = new URL(loc).hostname; if (h2 !== host) redirect = h2; } } catch {}
          return fin({ alive: true, hit: false, redirect });
        }
        jsonBody = status === 200 && head.includes("json"); // 老版本没有指纹头：只有 JSON 体才继续读，找 quota_per_unit
        if (!jsonBody) return fin({ alive: true, hit: false });
      }
      if (/"quota_per_unit"/.test(buf)) return fin({ alive: true, hit: true });
      if (buf.length > 98304) fin({ alive: true, hit: false });
    });
  });
}

class Sem {
  private q: (() => void)[] = [];
  constructor(private n: number) {}
  async acquire() { if (this.n > 0) { this.n--; return; } await new Promise<void>((r) => this.q.push(r)); }
  release() { const x = this.q.shift(); if (x) x(); else this.n++; }
}

// ---------- DoH 解析器 ----------
// 实测（2026-12-10）：容器的 UDP DNS 在 20 并发就 31% 超时、1000 并发 96% 超时，旧版 sweep 因此把大多数域名当「不存在」丢掉（区文件里其实 86% 能解析）。
// DoH 走 443：Google ≈1000/s、Cloudflare ≈300/s（再高被限流）。两家轮询，失败换另一家重试；仍失败的域名记入重试文件，绝不静默当作不存在。
type Prov = { name: string; host: string; path: (n: string) => string; sessions: (http2.ClientHttp2Session | null)[]; sem: Sem; rr: number };
const mkProv = (name: string, host: string, path: (n: string) => string, nconn: number, cap: number): Prov => ({ name, host, path, sessions: Array(nconn).fill(null), sem: new Sem(cap), rr: 0 });
function sess(p: Prov): http2.ClientHttp2Session {
  const i = p.rr++ % p.sessions.length;
  let c = p.sessions[i];
  if (!c || c.closed || c.destroyed) {
    c = http2.connect(`https://${p.host}`);
    c.on("error", () => { p.sessions[i] = null; });
    c.on("close", () => { p.sessions[i] = null; });
    c.on("goaway", () => { p.sessions[i] = null; });
    c.unref?.();
    p.sessions[i] = c;
  }
  return c;
}
type Dns = { rc: "OK" | "NXDOMAIN" | "NOA" | "FAIL"; ip?: string };
async function dohOnce(p: Prov, name: string): Promise<Dns> {
  await p.sem.acquire();
  try {
    return await new Promise<Dns>((resolve) => {
      let done = false, body = "";
      const fin = (v: Dns) => { if (!done) { done = true; clearTimeout(to); resolve(v); } };
      const to = setTimeout(() => { try { r.close(); } catch {} fin({ rc: "FAIL" }); }, 5000);
      let r: http2.ClientHttp2Stream;
      try { r = sess(p).request({ ":path": p.path(name), accept: "application/dns-json" }); } catch { clearTimeout(to); return resolve({ rc: "FAIL" }); }
      r.on("response", (h) => { if (h[":status"] !== 200) { try { r.close(); } catch {} fin({ rc: "FAIL" }); } });
      r.setEncoding("utf8");
      r.on("data", (d) => { body += d; });
      r.on("error", () => fin({ rc: "FAIL" }));
      r.on("end", () => {
        try {
          const j = JSON.parse(body);
          if (j.Status === 3) return fin({ rc: "NXDOMAIN" });
          if (j.Status !== 0) return fin({ rc: "FAIL" }); // SERVFAIL 等：换一家再问
          const a = (j.Answer ?? []).find((x: any) => x.type === 1);
          fin(a ? { rc: "OK", ip: a.data } : { rc: "NOA" });
        } catch { fin({ rc: "FAIL" }); }
      });
    });
  } finally { p.sem.release(); }
}
let PROVS: Prov[] | null = null;
const dnsStats = { ok: 0, nx: 0, noa: 0, fail: 0 };
async function resolveDoh(name: string): Promise<string | null | "FAIL"> {
  PROVS ??= [
    mkProv("google", "dns.google", (n) => `/resolve?name=${n}&type=A`, 8, Number(arg("doh-google", "700"))),
    mkProv("cloudflare", "cloudflare-dns.com", (n) => `/dns-query?name=${n}&type=A`, 4, Number(arg("doh-cf", "200"))),
  ];
  // 按名字哈希选首选，另一家兜底；总共最多 3 次尝试
  const h = name.length + name.charCodeAt(0);
  const order = [PROVS[h % 2], PROVS[(h + 1) % 2], PROVS[h % 2]];
  for (const p of order) {
    const r = await dohOnce(p, name);
    if (r.rc === "OK") { dnsStats.ok++; return r.ip!; }
    if (r.rc === "NXDOMAIN") { dnsStats.nx++; return null; }
    if (r.rc === "NOA") { dnsStats.noa++; return null; }
  }
  dnsStats.fail++;
  return "FAIL";
}
// 已核实的停放落地页 IP（verify.hn / afternic 下抽样 14/14 都落在这两个）；解析到这里的不再握手
const PARK_IPS = new Set(["13.248.169.48", "76.223.54.146"]);

async function sweep() {
  const file = process.argv[3];
  if (!file) return console.error("用法: sweep <域名清单，每行一个> [--conc 3000] [--tls 1200] [--procs 4] [--shard k/n] [--engine raw|fetch] [--prefixes api,ai] [--fast 3000]");
  const procs = Number(arg("procs", "1"));
  if (procs > 1 && !flag("child")) return sweepParallel(file, procs);
  let hosts = [...new Set(readFileSync(file === "-" ? 0 : file, "utf8").split(/\r?\n/).map((l) => l.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter((h) => h.includes(".")))];
  const sh = arg("shard"); // 多进程/多机：--shard 0/4 只处理 index%4==0
  if (sh) { const [k, n] = sh.split("/").map(Number); hosts = hosts.filter((_, i) => i % n === k); }
  // 区文件只有二级域名，中转站多挂在子域名（api./gateway./ai.…）：默认不放大；要放大就 --prefixes（只对「有响应」的二级域名再探）
  const prefixes = (arg("prefixes", "") ?? "").split(",").filter(Boolean);
  const engine = arg("engine", "raw");
  const db = loadDb();
  let done = 0, hit = 0, resolved = 0, alive = 0;
  const t0 = Date.now();
  const tick = setInterval(() => { console.error(`  ${done}/${hosts.length} 解析成功 ${resolved} DNS失败 ${dnsStats.fail} 有响应 ${alive} 命中 ${hit} ${(done / ((Date.now() - t0) / 1000)).toFixed(0)}/s`); saveDb(db); }, 15000);
  const record = async (origin: string) => {
    const s = await verify(origin, "sweep", db[origin]);
    // 指纹中但价目不公开（pricing 要登录）：也记一条空报价站，标记需人工拿价
    const rec: Site = s ?? { origin, name: "", version: "", rate: 7.3, register: true, firstSeen: new Date().toISOString(), lastOk: new Date().toISOString(), fails: 0, source: "sweep", offers: [] };
    rec.sources = [...new Set([...(db[origin]?.sources ?? []), "sweep"])];
    if (!db[origin]) console.error(`  ★ 新站 ${origin} ${rec.name} 报价${rec.offers.length}`);
    db[origin] = rec;
    hit++;
  };
  const dnsMode = arg("dns", "doh"); // doh | system
  const failList: string[] = [];
  let parked = 0;
  const tlsSem = new Sem(Number(arg("tls", "3000")));
  const ms = Number(arg("fast", "3000"));
  const seenRedirect = new Set<string>();
  // 返回：是否有响应（用于决定要不要放大子域前缀）
  const probeRaw = async (h: string, depth = 0): Promise<boolean> => {
    const ip0 = dnsMode === "doh" ? await resolveDoh(h) : await resolve4(h);
    if (ip0 === "FAIL") { failList.push(h); return false; }
    const ip = ip0;
    if (!ip) return false;
    if (PARK_IPS.has(ip)) { parked++; return false; }
    resolved++;
    await tlsSem.acquire();
    let r: Raw;
    try { r = await rawGet(ip, h, ms); } finally { tlsSem.release(); }
    if (r.alive) alive++;
    if (r.hit) { await record(`https://${h}`); return true; }
    if (r.redirect && depth < 1 && !seenRedirect.has(r.redirect)) { seenRedirect.add(r.redirect); await probeRaw(r.redirect, depth + 1); } // apex → www 之类
    return r.alive;
  };
  await pool(hosts, Number(arg("conc", engine === "raw" ? "4000" : "600")), async (h) => {
    if (engine === "raw") {
      const live = await probeRaw(h);
      if (live && h.split(".").length === 2) for (const p of prefixes) await probeRaw(`${p}.${h}`);
    } else {
      const origin = await fingerprint(h);
      if (origin) await record(origin);
    }
    done++;
  });
  clearInterval(tick);
  saveDb(db);
  if (failList.length) {
    const ff = join(dirname(DB_PATH), `dns-fail.${process.pid}.txt`);
    writeFileSync(ff, failList.join("\n") + "\n");
    console.error(`DNS 三次仍失败 ${failList.length} 个，已写入 ${ff}（重跑 sweep 这个文件即可补扫）`);
  }
  console.error(`DNS 统计：成功 ${dnsStats.ok} 不存在 ${dnsStats.nx} 无A记录 ${dnsStats.noa} 失败 ${dnsStats.fail}；停放IP跳过 ${parked}`);
  console.error(`扫 ${hosts.length} 域名（解析成功 ${resolved}，有响应 ${alive}），命中 ${hit}，${(hosts.length / ((Date.now() - t0) / 1000)).toFixed(0)}/s，库共 ${Object.keys(db).length} 站（其中价目不公开 ${Object.values(db).filter((x) => !x.offers.length).length}）`);
}

// 多进程：单个 Node 进程吃不满多核；每个子进程写自己的分库，结束后合并，避免并发写同一个文件
async function sweepParallel(file: string, procs: number) {
  const parts: string[] = [];
  await Promise.all(Array.from({ length: procs }, (_, i) => new Promise<void>((resolve) => {
    const part = DB_PATH.replace(/\.json$/, `.part${i}.json`);
    parts.push(part);
    const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1).filter((a, j, arr) => !(a === "--procs" || arr[j - 1] === "--procs")), "--child", "--shard", `${i}/${procs}`], { env: { ...process.env, RELAY_SCOUT_DB: part }, stdio: ["ignore", "inherit", "pipe"] });
    child.stderr!.on("data", (d) => process.stderr.write(String(d).split("\n").filter(Boolean).map((l) => `[${i}]${l}`).join("\n") + "\n"));
    child.on("exit", () => resolve());
  })));
  const main = loadDb();
  let merged = 0;
  for (const part of parts) {
    if (!existsSync(part)) continue;
    const pd: Db = JSON.parse(readFileSync(part, "utf8"));
    for (const [o, s] of Object.entries(pd)) {
      const old = main[o];
      main[o] = { ...s, firstSeen: old?.firstSeen ?? s.firstSeen, sources: [...new Set([...(old?.sources ?? []), ...(s.sources ?? [])])] };
      merged++;
    }
    unlinkSync(part);
  }
  saveDb(main);
  console.error(`并行 ${procs} 进程完成，合并 ${merged} 个命中站，库共 ${Object.keys(main).length} 站`);
}

// ---------- 覆盖率：捕获—再捕获 ----------
// 两个互相独立的来源 A、B，各找到 nA、nB 个站，重合 m 个 ⇒ 总数 ≈ nA·nB/m（Lincoln–Petersen）。
// 来源越不独立估计越偏低，所以这是下限；只有「全量扫」那条路和别的来源比才接近独立。
function coverage() {
  const sites = Object.values(loadDb());
  const by = new Map<string, Set<string>>();
  for (const s of sites) for (const src of s.sources ?? [s.source]) (by.get(src) ?? by.set(src, new Set()).get(src)!).add(s.origin);
  const names = [...by.keys()];
  console.log(`库 ${sites.length} 站；来源：${names.map((n) => `${n}=${by.get(n)!.size}`).join(" ")}`);
  console.log(`只被一个来源找到的站：${sites.filter((s) => (s.sources ?? [s.source]).length === 1).length}（这类越多，漏掉的越多）`);
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) {
      const a = by.get(names[i])!, b = by.get(names[j])!;
      const m = [...a].filter((x) => b.has(x)).length;
      console.log(`${names[i]} × ${names[j]}：重合 ${m}${m >= 5 ? `，估总数 ≈ ${Math.round((a.size * b.size) / m)}，当前覆盖 ≈ ${Math.round((sites.length / ((a.size * b.size) / m)) * 100)}%` : "（重合太少，估不出）"}`);
    }
}

// ---------- 目标模型盯盘 ----------
// 每个目标：正则（匹配模型名或描述）+ 可比单位。同一单位才排名；价格已折人民币（含 group 倍率与站点充值汇率）。
const TARGETS: { name: string; re: RegExp; unitOnly?: string[] }[] = [
  { name: "Gemini 4", re: /gemini[-_.\s]*4(?!\d)/i },
  { name: "Seedance 2.5", re: /(seedance|seadance|seadanco|doubao-seed\w*|\bsd)[-_.\s]*2[-_.]?5/i },
  { name: "GPT Image 2/2.5/2.6", re: /gpt[-_.\s]*image[-_.\s]*2/i }, // 不少站把 2.5/2.6 路由到同一后端，名字写 gpt-image-2
  { name: "Gemini（任意型号，按次/按张）", re: /gemini/i, unitOnly: ["call", "image"] },
  { name: "DeepSeek V4.1 Flash(1017)", re: /deepseek.*(v?4[-_.]?1).*flash|deepseek.*flash.*(v?4[-_.]?1)/i },
];

function watch() {
  const top = Number(arg("top", "5"));
  const sites = Object.values(loadDb()).filter((s) => s.fails < 3);
  for (const t of TARGETS) {
    const all = sites.flatMap((s) => s.offers.filter((o) => t.re.test(o.model) || t.re.test(o.note)).map((o) => ({ s, o })));
    const free = all.filter((r) => r.o.conf === "free" && (!t.unitOnly || t.unitOnly.includes(r.o.unit)));
    const rows = (flag("all") ? all.filter((r) => r.o.conf !== "free") : all.filter((r) => r.o.conf !== "suspect" && r.o.conf !== "free")).filter((r) => !t.unitOnly || t.unitOnly.includes(r.o.unit));
    console.log(`\n== ${t.name}：可信 ${rows.length} 条 / ${new Set(rows.map((r) => r.s.origin)).size} 站（另有 ${all.length - rows.length - free.length} 条占位价/公益倍率已隐藏，--all 查看；免费池 ${new Set(free.map((r) => r.s.origin)).size} 站${free.length ? "：" + [...new Set(free.map((r) => r.s.origin))].slice(0, 3).join(" ") : ""}）`);
    const byUnit = new Map<string, typeof rows>();
    for (const r of rows) (byUnit.get(r.o.unit) ?? byUnit.set(r.o.unit, []).get(r.o.unit)!).push(r);
    for (const [unit, rs] of [...byUnit].sort((a, b) => b[1].length - a[1].length)) {
      rs.sort((a, b) => a.o.cny - b.o.cny);
      console.log(`  [${unit}]`);
      for (const { s, o } of rs.slice(0, top)) {
        const mark = /1017|10月17/.test(o.model + o.note) ? " ★1017" : "";
        console.log(`   ¥${o.cny.toFixed(4).padStart(9)}${o.outCny ? ` (out ¥${o.outCny.toFixed(2)})` : ""}  ${o.model}  ${s.origin}${o.grp && o.grp !== "default" ? ` [组:${o.grp}]` : ""}${o.conf === "est" ? " [token估算]" : ""}${s.usdRate && s.disp !== "USD" && Math.abs(s.usdRate - s.rate) > 0.01 ? ` [币种存疑:充值价${s.rate}≠显示汇率${s.usdRate}，实付可能×${(s.usdRate / s.rate).toFixed(1)}]` : ""}${s.disp === "USD" ? " [显示USD，充值价" + s.rate + "：实付币种待核，¥可能×7.2]" : ""}${s.register ? "" : " [关注册]"}${mark}  ${o.note.slice(0, 40)}`);
      }
    }
  }
}

// ---------- CT 日志 tailer：不依赖 ICANN 的全量枚举 ----------
// 任何上了 HTTPS 的站，证书都会写进公开 CT 日志（含子域名；LE 证书 90 天一换，长跑 60 天≈覆盖全部在线站）。
// 直接读日志 get-entries，从证书字节里抽 dNSName，去重后用 API 层指纹快速探测。certstream 公共服务实测只连不推数据，不用。
//   ct [argon|nimbus|sabre|<日志URL>] [--minutes 5] [--back 200000] [--conc 200] [--workers 4]
const CT_LOGS: Record<string, string> = {
  argon: "https://ct.googleapis.com/logs/us1/argon2026h2",
  nimbus: "https://ct.cloudflare.com/logs/nimbus2026",
  sabre: "https://sabre2026h2.ct.sectigo.com",
};
const CA_NOISE = /(lencr\.org|letsencrypt|digicert|sectigo|globalsign|pki\.goog|ssl\.com|comodoca|identrust|amazontrust|usertrust|google\.com$|microsoft|trustasia|certum|entrust|buypass|zerossl|actalis|ocsp|crl\.|\.pki\.|geotrust|thawte|godaddy|starfieldtech)/i;
const NAME_RE = /[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+\.[a-z]{2,24}|[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.[a-z]{2,24}/g;

// 关键词预过滤：实测不过滤时 2.3 万个随机域名命中 0（中转站占全部域名比例极低）。已知库里 3/4 的站在 api./gateway./ai./newapi./llm. 等子域上。
// 代价：apex 名里没有关键词的站（如 v6k.top）会被漏，要靠 --filter none 的全量路线（VPS 上长跑）补。
const KEY_RE = /(^|[.-])(ai|api|apis|gpt|gpts|llm|claude|gemini|deepseek|gateway|newapi|new-api|oneapi|one-api|router|relay|proxy|openai|chatgpt|aigc|token|key|pro|v1|model|models|nano|banana|sora|seedance|midjourney|mj)([.-]|\d|$)|api|gpt|llm|claude|gemini|deepseek|gateway|router|relay|openai|aigc|token/i;

function namesFromLeaf(b64: string): string[] {
  const text = Buffer.from(b64, "base64").toString("latin1").toLowerCase();
  const out: string[] = [];
  for (const m of text.matchAll(NAME_RE)) {
    const n = m[0];
    if (n.length < 5 || CA_NOISE.test(n) || /^\d+(\.\d+)+$/.test(n)) continue;
    out.push(n);
  }
  return out;
}

async function ct() {
  const preset = process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : "argon";
  const base = CT_LOGS[preset] ?? preset;
  const minutes = Number(arg("minutes", "5"));
  const conc = Number(arg("conc", "200"));
  const workers = Number(arg("workers", "12"));
  const filterOn = arg("filter", "relay") !== "none";
  const sth: any = await getJson(`${base}/ct/v1/get-sth`);
  if (!sth?.tree_size) return console.error(`读不到 ${base}/ct/v1/get-sth`);
  const posFile = join(dirname(DB_PATH), `ct-${preset.replace(/\W+/g, "_")}.pos`);
  const saved = existsSync(posFile) ? Number(readFileSync(posFile, "utf8")) : 0;
  // 落后太多就跳到近端：只追最近 --back 条，避免被几十亿的历史拖住
  let pos = Math.max(saved, sth.tree_size - Number(arg("back", "200000")));
  const db = loadDb();
  const seen = new Set<string>();
  const queue: string[] = [];
  const deadline = Date.now() + minutes * 60_000;
  let entries = 0, probed = 0, hit = 0, fetchErr = 0;
  const t0 = Date.now();
  const tick = setInterval(() => { console.error(`  [${((Date.now() - t0) / 1000).toFixed(0)}s] 证书条目 ${entries}  去重域名 ${seen.size}  已探 ${probed}  队列 ${queue.length}  命中 ${hit}  拉取失败 ${fetchErr}`); saveDb(db); }, 15000);

  const fetchWorker = async () => {
    while (Date.now() < deadline) {
      if (queue.length > 20000) { await new Promise((r) => setTimeout(r, 500)); continue; } // 探测跟不上就别再拉
      const start = pos; pos += 256; // 每个 worker 独占一个 256 区间，日志单次少返回就在区间内补读，不回退共享游标（否则重复读）
      let cur = start;
      while (cur < start + 256 && Date.now() < deadline) {
        const d = await getJson(`${base}/ct/v1/get-entries?start=${cur}&end=${start + 255}`);
        if (!d?.entries?.length) { fetchErr++; await new Promise((r) => setTimeout(r, 1500)); continue; }
        for (const e of d.entries) {
          entries++;
          for (const n of namesFromLeaf(e.leaf_input)) {
            if (seen.has(n)) continue;
            seen.add(n);
            if (filterOn && !KEY_RE.test(n)) continue;
            if (!db[`https://${n}`]) queue.push(n);
          }
        }
        cur += d.entries.length;
      }
    }
  };
  const probeWorker = async () => {
    while (Date.now() < deadline || (queue.length && Date.now() < deadline + 30_000)) { // 到点后最多再排水 30 秒
      const h = queue.pop(); // 后进先出：先探最新的
      if (!h) { if (Date.now() >= deadline) break; await new Promise((r) => setTimeout(r, 200)); continue; }
      probed++;
      const origin = await fingerprint(h);
      if (!origin) continue;
      const s = await verify(origin, "ct", db[origin]);
      const rec: Site = s ?? { origin, name: "", version: "", rate: 7.3, register: true, firstSeen: new Date().toISOString(), lastOk: new Date().toISOString(), fails: 0, source: "ct", offers: [] };
      rec.sources = [...new Set([...(db[origin]?.sources ?? []), "ct"])];
      if (!db[origin]) console.error(`  ★ 新站 ${origin} ${rec.name} 报价${rec.offers.length}`);
      db[origin] = rec; hit++;
    }
  };
  await Promise.all([...Array.from({ length: workers }, fetchWorker), ...Array.from({ length: conc }, probeWorker)]);
  clearInterval(tick);
  writeFileSync(posFile, String(pos));
  saveDb(db);
  const secs = (Date.now() - t0) / 1000;
  console.error(`CT ${preset}：${secs.toFixed(0)}s 读 ${entries} 条证书（${(entries / secs).toFixed(0)}/s），去重域名 ${seen.size}，探测 ${probed}（${(probed / secs).toFixed(0)}/s），命中 ${hit}；库共 ${Object.keys(db).length} 站`);
}

// ---------- 上下游图谱 ----------
// 假设：下游站 = 上游报价 × 近似恒定的加价。判据：两站共有的「稀有模型」（全库只有 ≤RARE 个站携带）上，price_B/price_A 高度集中。
// 为什么只看稀有模型：常见模型大家都是「官方价 × 自家倍率」，两个互不相干的站也会呈现恒定比值，不说明谁进货自谁；
// 稀有名字（专属渠道别名、特价档位）才带着上游的指纹。比值 ≈1 → 同源镜像（无向）；比值 >1 且集中 → 低价者是上游。
function graph() {
  const db = loadDb();
  const MIN = Number(arg("min-shared", "4"));
  const RARE = Number(arg("rare", "40"));
  const TIGHT = Number(arg("tight", "0.06"));
  const MINTIGHT = Number(arg("min-tight", "0.7"));
  const norm = (m: string) => m.toLowerCase().replace(/^\[[^\]]*\]/, "").trim();
  const sites = Object.values(db).filter((s) => s.offers?.length);
  const idx: string[] = [];
  const price: Map<string, number>[] = [];
  for (const s of sites) {
    const m = new Map<string, number>();
    for (const o of s.offers) {
      if (o.conf === "suspect" || o.conf === "free" || !(o.cny > 0)) continue;
      const k = `${norm(o.model)}|${o.unit}`;
      const prev = m.get(k);
      if (prev === undefined || o.cny < prev) m.set(k, o.cny);
    }
    if (m.size) { idx.push(s.origin); price.push(m); }
  }
  const carriers = new Map<string, number[]>();
  price.forEach((m, i) => { for (const k of m.keys()) { const a = carriers.get(k); if (a) a.push(i); else carriers.set(k, [i]); } });
  const rareShared = new Map<number, number>(); // i*N+j (i<j) -> 稀有共有数
  const N = idx.length;
  for (const [, arr] of carriers) {
    if (arr.length < 2 || arr.length > RARE) continue;
    for (let a = 0; a < arr.length; a++) for (let b = a + 1; b < arr.length; b++) {
      const key = arr[a] * N + arr[b];
      rareShared.set(key, (rareShared.get(key) ?? 0) + 1);
    }
  }
  type Edge = { up: string; down: string; ratio: number; tight: number; rare: number; shared: number; allTight: number; kind: "markup" | "clone" | "currency"; score: number };
  const edges: Edge[] = [];
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  for (const [key, rc] of rareShared) {
    if (rc < MIN) continue;
    const i = Math.floor(key / N), j = key % N;
    const pi = price[i], pj = price[j];
    const rareRatios: number[] = [], allRatios: number[] = [];
    for (const [k, v] of pi) {
      const w = pj.get(k); if (w === undefined) continue;
      const r = w / v; allRatios.push(r);
      if ((carriers.get(k)?.length ?? 99) <= RARE) rareRatios.push(r);
    }
    let m = med(rareRatios);
    let up = i, down = j;
    if (m < 1) { up = j; down = i; m = 1 / m; rareRatios.forEach((_, n) => (rareRatios[n] = 1 / rareRatios[n])); allRatios.forEach((_, n) => (allRatios[n] = 1 / allRatios[n])); }
    const tightOf = (rs: number[], mm: number) => rs.filter((r) => Math.abs(r / mm - 1) <= TIGHT).length / rs.length;
    const tight = tightOf(rareRatios, m);
    if (tight < MINTIGHT) continue;
    const kind: Edge["kind"] = m < 1.03 ? "clone" : [7.3, 7.2, 7.0, 7.1].some((x) => Math.abs(m / x - 1) < 0.04) ? "currency" : m > 6 ? "currency" : "markup";
    edges.push({ up: idx[up], down: idx[down], ratio: m, tight, rare: rareRatios.length, shared: allRatios.length, allTight: tightOf(allRatios, m), kind, score: tight * Math.min(1, rareRatios.length / 10) });
  }
  // 同源镜像 → 并查集
  const parent = new Map<string, string>();
  const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) { parent.set(x, x); return x; } const r = find(p); parent.set(x, r); return r; };
  for (const e of edges) if (e.kind === "clone") parent.set(find(e.up), find(e.down));
  // 传递性约简：A→B、B→C 且比值相乘≈A→C，则 A→C 是推出来的，不是直连
  const dir = edges.filter((e) => e.kind === "markup");
  const byUp = new Map<string, Edge[]>();
  for (const e of dir) { const a = byUp.get(e.up); if (a) a.push(e); else byUp.set(e.up, [e]); }
  const keep = dir.filter((e) => !(byUp.get(e.up) ?? []).some((ab) => ab !== e && (byUp.get(ab.down) ?? []).some((bc) => bc.down === e.down && Math.abs((ab.ratio * bc.ratio) / e.ratio - 1) < 0.1)));
  // 每个站只保留得分最高的 3 条入边
  const inc = new Map<string, Edge[]>();
  for (const e of keep) { const a = inc.get(e.down); if (a) a.push(e); else inc.set(e.down, [e]); }
  const final: Edge[] = [];
  for (const [, a] of inc) final.push(...a.sort((x, y) => y.score - x.score).slice(0, 3));
  final.sort((a, b) => b.score - a.score || b.rare - a.rare);
  const groups = new Map<string, string[]>();
  for (const o of parent.keys()) { const r = find(o); const a = groups.get(r); if (a) a.push(o); else groups.set(r, [o]); }
  const cloneGroups = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  const name = (o: string) => o.replace(/^https?:\/\//, "");
  console.log(`参与比价的站 ${N}；稀有模型≤${RARE}站；候选边 ${edges.length}（加价 ${edges.filter((e) => e.kind === "markup").length} / 同源镜像 ${edges.filter((e) => e.kind === "clone").length} / 币种倍数 ${edges.filter((e) => e.kind === "currency").length}）；约简后加价边 ${final.length}`);
  console.log(`\n== 同源镜像组（价格几乎一致，共享稀有模型）：${cloneGroups.length} 组`);
  for (const g of cloneGroups.slice(0, 15)) console.log(`  [${g.length}] ${g.map(name).join("  ")}`);
  console.log(`\n== 上游 → 下游（比值=下游/上游；稀有=共有稀有模型数；贴合=比值落在±${TIGHT * 100}%内的占比）`);
  for (const e of final.slice(0, Number(arg("top", "40")))) console.log(`  ${name(e.up)}  →  ${name(e.down)}   ×${e.ratio.toFixed(2)}  稀有${e.rare} 贴合${(e.tight * 100).toFixed(0)}%  全部${e.shared}共有/${(e.allTight * 100).toFixed(0)}%贴合`);
  const downCount = new Map<string, number>();
  for (const e of final) downCount.set(e.up, (downCount.get(e.up) ?? 0) + 1);
  const roots = [...downCount.entries()].filter(([o]) => !final.some((e) => e.down === o)).sort((a, b) => b[1] - a[1]).slice(0, 10);
  console.log(`\n== 疑似源头（有下游、自己无上游）`);
  for (const [o, n] of roots) console.log(`  ${name(o)}  下游 ${n}`);
  // 组级图谱：同源镜像合并成一个节点，避免 38 个同价站把图炸成毛球
  const gid = (o: string) => (parent.has(o) ? find(o) : o);
  const gsize = (g: string) => groups.get(g)?.length ?? 1;
  const glabel = (g: string) => (gsize(g) > 1 ? `[${gsize(g)}站]${name(g)}…` : name(g));
  const gmap = new Map<string, { up: string; down: string; ratios: number[]; score: number; rare: number }>();
  for (const e of dir) {
    const ug = gid(e.up), dg = gid(e.down);
    if (ug === dg) continue;
    const k = `${ug}>${dg}`;
    const cur = gmap.get(k) ?? { up: ug, down: dg, ratios: [], score: 0, rare: 0 };
    cur.ratios.push(e.ratio); cur.score = Math.max(cur.score, e.score); cur.rare = Math.max(cur.rare, e.rare);
    gmap.set(k, cur);
  }
  const gedges = [...gmap.values()].map((g) => ({ ...g, ratio: med(g.ratios), n: g.ratios.length }));
  const gUp = new Map<string, typeof gedges>();
  for (const e of gedges) { const a = gUp.get(e.up); if (a) a.push(e); else gUp.set(e.up, [e]); }
  const gKeep = gedges.filter((e) => !(gUp.get(e.up) ?? []).some((ab) => ab !== e && (gUp.get(ab.down) ?? []).some((bc) => bc.down === e.down && Math.abs((ab.ratio * bc.ratio) / e.ratio - 1) < 0.1)));
  const gInc = new Map<string, typeof gedges>();
  for (const e of gKeep) { const a = gInc.get(e.down); if (a) a.push(e); else gInc.set(e.down, [e]); }
  const gFinal: typeof gedges = [];
  for (const [, a] of gInc) gFinal.push(...a.sort((x, y) => y.score - x.score).slice(0, 2));
  gFinal.sort((a, b) => b.score * Math.log2(1 + b.n) - a.score * Math.log2(1 + a.n));
  console.log(`\n== 组级图谱（镜像组合并为一个节点；n=成员间支持的边数）：${gFinal.length} 条`);
  for (const e of gFinal.slice(0, Number(arg("gtop", "40")))) console.log(`  ${glabel(e.up)}  →  ${glabel(e.down)}   ×${e.ratio.toFixed(2)}  n=${e.n} 稀有${e.rare}`);
  const cur = edges.filter((e) => e.kind === "currency").sort((a, b) => b.score - a.score).slice(0, Number(arg("ctop", "12")));
  console.log(`\n== 币种倍数对（价格底座相同、差约 7.3 倍；其一的币种口径很可能标错，是核币种的线索）`);
  for (const e of cur) console.log(`  ${name(e.up)}  ↔  ${name(e.down)}   ×${e.ratio.toFixed(2)}  稀有${e.rare} 贴合${(e.tight * 100).toFixed(0)}%  站点币种 ${db[e.up]?.disp ?? "?"}/${db[e.down]?.disp ?? "?"}`);
  const out = join(dirname(DB_PATH), "graph.json");
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), params: { MIN, RARE, TIGHT, MINTIGHT }, cloneGroups, groupEdges: gFinal.map((e) => ({ up: e.up, down: e.down, ratio: e.ratio, n: e.n, rare: e.rare, score: e.score, upMembers: groups.get(e.up) ?? [e.up], downMembers: groups.get(e.down) ?? [e.down] })), edges: final, allEdges: edges }, null, 1));
  console.log(`\n已写 ${out}`);
  // 自包含网页：力导向布局，无外部依赖。节点=站（镜像组合并），边=上游→下游，标签=加价倍数
  const nodes = new Map<string, { id: string; label: string; size: number; members: string[] }>();
  const addN = (g: string) => { if (!nodes.has(g)) nodes.set(g, { id: g, label: glabel(g), size: gsize(g), members: groups.get(g) ?? [g] }); };
  for (const e of gFinal) { addN(e.up); addN(e.down); }
  const view = { nodes: [...nodes.values()], links: gFinal.map((e) => ({ source: e.up, target: e.down, ratio: e.ratio, n: e.n, rare: e.rare })) };
  const page = `<!doctype html><meta charset="utf-8"><title>中转站上下游图谱</title>
<style>html,body{margin:0;height:100%;background:#0f1419;color:#d7dde4;font:13px/1.4 system-ui,sans-serif}svg{width:100vw;height:100vh;display:block}
.l{stroke:#4b6a88;stroke-opacity:.75;fill:none}.lab{fill:#d7dde4;font-size:17px;pointer-events:none;text-anchor:middle}.rt{fill:#f2b84b;font-size:14px;pointer-events:none;text-anchor:middle}
#tip{position:fixed;left:12px;top:12px;background:#171e26dd;padding:8px 10px;border-radius:6px;max-width:440px}#info{position:fixed;right:12px;bottom:12px;background:#171e26dd;padding:8px 10px;border-radius:6px;max-width:460px;max-height:40vh;overflow:auto;white-space:pre-wrap}</style>
<div id="tip">自上而下：上游 → 下游（箭头指向下游），金色数字 = 下游 / 上游 的价格倍数。红色大圆 = 同价镜像组（成员越多越大），绿色 = 源头，蓝色 = 有上游。点节点看成员；滚轮缩放，拖空白处平移，可拖节点。</div><div id="info"></div><svg></svg>
<script>
const D=${JSON.stringify(view)};
const W=2600,H=1700,svg=document.querySelector('svg'),info=document.getElementById('info');
const NS='http://www.w3.org/2000/svg',el=(t,a)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);svg.appendChild(e);return e};
const defs=el('defs',{});defs.innerHTML='<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#6f93b5"/></marker>';
const byId=new Map(D.nodes.map(n=>(n.r=10+Math.sqrt(n.size)*6,[n.id,n])));
D.links.forEach(l=>{l.s=byId.get(l.source);l.t=byId.get(l.target)});
const inD=new Map();D.links.forEach(l=>inD.set(l.target,(inD.get(l.target)||0)+1));
// 最长路径分层（限深防环）
const depth=new Map();const dfs=(id,d)=>{if(d>14||(depth.get(id)??-1)>=d)return;depth.set(id,d);D.links.forEach(l=>{if(l.source===id)dfs(l.target,d+1)})};
D.nodes.filter(n=>!inD.get(n.id)).forEach(n=>dfs(n.id,0));D.nodes.forEach(n=>{if(!depth.has(n.id))depth.set(n.id,0)});
const maxD=Math.max(1,...depth.values()),layers=Array.from({length:maxD+1},()=>[]);D.nodes.forEach(n=>layers[depth.get(n.id)].push(n));
// 重心排序减少交叉
layers[0].sort((a,b)=>b.size-a.size);
for(let it=0;it<6;it++)for(let d=1;d<=maxD;d++){const pos=new Map();layers[d-1].forEach((n,i)=>pos.set(n.id,i/Math.max(1,layers[d-1].length-1)));
 layers[d].forEach(n=>{const ps=D.links.filter(l=>l.target===n.id&&pos.has(l.source)).map(l=>pos.get(l.source));n.bc=ps.length?ps.reduce((x,y)=>x+y,0)/ps.length:.5});layers[d].sort((a,b)=>a.bc-b.bc)}
const gap=(H-340)/maxD;
layers.forEach((L,d)=>L.forEach((n,i)=>{n.x=(i+.5)/L.length*(W-200)+100;n.y=210+d*gap+(L.length>12?(i%3)*34:0)}));
const gl=D.links.map(l=>{l.L=el('line',{class:'l','marker-end':'url(#a)','stroke-width':1+Math.log2(1+l.n)});l.T=el('text',{class:'rt'});l.T.textContent='×'+l.ratio.toFixed(2);return l});
const gn=D.nodes.map(n=>{n.C=el('circle',{r:n.r,fill:n.size>1?'#c0504d':(inD.get(n.id)?'#4f81bd':'#9bbb59'),stroke:'#0f1419','stroke-width':1.5,style:'cursor:pointer'});n.T=el('text',{class:'lab'});n.T.textContent=n.label.replace(/^https?:\\/\\//,'');
 n.C.onclick=()=>info.textContent=n.label+'\\n'+n.members.join('\\n');n.C.onmousedown=e=>{n.drag=1;e.preventDefault()};return n});
const draw=()=>{for(const n of gn){n.C.setAttribute('cx',n.x);n.C.setAttribute('cy',n.y);n.T.setAttribute('x',n.x);n.T.setAttribute('y',n.y+n.r+17)}
 for(const l of gl){const dx=l.t.x-l.s.x,dy=l.t.y-l.s.y,d=Math.sqrt(dx*dx+dy*dy)||1;l.L.setAttribute('x1',l.s.x+dx/d*l.s.r);l.L.setAttribute('y1',l.s.y+dy/d*l.s.r);l.L.setAttribute('x2',l.t.x-dx/d*(l.t.r+3));l.L.setAttribute('y2',l.t.y-dy/d*(l.t.r+3));l.T.setAttribute('x',l.s.x+dx*.35);l.T.setAttribute('y',l.s.y+dy*.35-4)}};
let vb=[0,0,W,H];const setVB=()=>svg.setAttribute('viewBox',vb.join(' '));setVB();
const toV=e=>{const r=svg.getBoundingClientRect(),s=Math.max(vb[2]/r.width,vb[3]/r.height);return[vb[0]+(e.clientX-r.left)*s,vb[1]+(e.clientY-r.top)*s,s]};
svg.onwheel=e=>{e.preventDefault();const k=e.deltaY>0?1.12:1/1.12,[mx,my]=toV(e);vb=[mx-(mx-vb[0])*k,my-(my-vb[1])*k,vb[2]*k,vb[3]*k];setVB()};
let pan=null;svg.onmousedown=e=>{if(e.target===svg)pan=[e.clientX,e.clientY]};
onmousemove=e=>{if(pan){const s=toV(e)[2];vb[0]-=(e.clientX-pan[0])*s;vb[1]-=(e.clientY-pan[1])*s;pan=[e.clientX,e.clientY];setVB()}for(const n of gn)if(n.drag){const[x,y]=toV(e);n.x=x;n.y=y;draw()}};
onmouseup=()=>{pan=null;gn.forEach(n=>n.drag=0)};
draw();
</script>`;
  const htmlOut = join(dirname(DB_PATH), "graph.html");
  writeFileSync(htmlOut, page);
  console.log(`网页 ${htmlOut}`);

}

// trace：用一把该站的 key，故意发会在「上游」才失败的请求，从层层透传的报错里数出链路深度、抠出上游痕迹。
// new-api 每过一层都会在报错尾巴追加一个 (request id: …)；上游的报错正文、品牌词、域名、透传头也会原样带下来。
// 报错请求在 new-api 里预扣后会退回，正常不计费；但仍需该站账号，key 只从环境变量读，不打印、不落盘。
//   RELAY_KEY=sk-... npx tsx scout-relays.ts trace https://某站 [--model 某个便宜文本模型]
async function trace() {
  const base = (process.argv[3] ?? "").replace(/\/+$/, "");
  const key = process.env.RELAY_KEY;
  if (!base || !key) { console.error("用法: RELAY_KEY=sk-... trace <站点URL> [--model 模型]"); process.exit(1); }
  const H = { authorization: `Bearer ${key}`, "content-type": "application/json" };
  const call = async (label: string, path: string, body?: unknown) => {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 60000);
    try {
      // 站点常把 apex 302 到 www；fetch 跟 302 会把 POST 变 GET，所以手动跟、保留方法
      let url = base + path, r: Response;
      for (let i = 0; ; i++) {
        r = await fetch(url, { method: body ? "POST" : "GET", headers: H, body: body ? JSON.stringify(body) : undefined, signal: c.signal, redirect: "manual" });
        const loc = r.headers.get("location");
        if (r.status >= 300 && r.status < 400 && loc && i < 3) { url = new URL(loc, url).toString(); continue; }
        break;
      }
      const txt = (await r.text()).slice(0, 4000);
      const hdr = [...r.headers].filter(([k]) => /request-id|oneapi|newapi|x-|server|via|cf-ray|openai|anthropic/i.test(k)).map(([k, v]) => `${k}: ${v}`);
      return { label, status: r.status, txt, hdr };
    } catch (e) { return { label, status: 0, txt: String(e), hdr: [] as string[] }; }
    finally { clearTimeout(t); }
  };
  const models = await call("模型列表", "/v1/models");
  let model = arg("model");
  if (!model) {
    try {
      const ids: string[] = JSON.parse(models.txt).data.map((m: { id: string }) => m.id);
      model = ids.find((m) => /(mini|flash|lite|nano|haiku|small)/i.test(m) && !/(image|video|audio|tts|embed|seedance)/i.test(m)) ?? ids[0];
    } catch {}
  }
  const msg = [{ role: "user", content: "hi" }];
  const res = [
    models,
    await call("基线：不存在的模型（只会在本站报错）", "/v1/chat/completions", { model: "zz-no-such-model-" + Date.now(), messages: msg }),
    await call(`非法参数 max_tokens=-1（${model}）`, "/v1/chat/completions", { model, messages: msg, max_tokens: -1 }),
    await call(`非法参数 temperature=9（${model}）`, "/v1/chat/completions", { model, messages: msg, temperature: 9 }),
    await call(`非法角色（${model}）`, "/v1/chat/completions", { model, messages: [{ role: "zz", content: "hi" }] }),
  ];
  for (const r of res) {
    const ids = [...r.txt.matchAll(/request id:?\s*([\w-]{8,})/gi)].map((m) => m[1]);
    const doms = [...new Set([...r.txt.matchAll(/([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})/gi)].map((m) => m[1]))];
    console.log(`\n== ${r.label}  HTTP ${r.status}  request id ×${ids.length}${ids.length > 1 ? "（>1 ＝ 至少还有一层上游）" : ""}`);
    if (r.hdr.length) console.log("  头：" + r.hdr.join(" | "));
    if (doms.length) console.log("  正文里的域名：" + doms.join(" "));
    console.log("  正文：" + (r.label === "模型列表" ? r.txt.slice(0, 300) : r.txt.slice(0, 1200)).replace(/\s+/g, " "));
  }
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "discover") await discover();
  else if (cmd === "rank") rank();
  else if (cmd === "sweep") await sweep();
  else if (cmd === "watch") watch();
  else if (cmd === "ct") await ct();
  else if (cmd === "hunt") { await discover(); watch(); } // 一条龙：发现 → 验证 → 目标盯盘，cron 直接调这个
  else if (cmd === "coverage") coverage();
  else if (cmd === "graph") graph();
  else if (cmd === "trace") await trace();
  else console.error("用法: sweep <域名清单> | coverage | discover [--days N --pages N --seeds 文件 --crawl] | rank <模型正则> [--kind --unit --top]");
}
main();
