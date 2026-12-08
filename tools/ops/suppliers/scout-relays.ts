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

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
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
};
type Site = {
  origin: string;
  name: string;
  version: string;
  rate: number; // ¥/USD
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
const saveDb = (db: Db) => {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  writeFileSync(DB_PATH, JSON.stringify(db, null, 1));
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

const TITLES = ["New API", "One API", "VoAPI", "Veloera", "Done Hub", "AnyRouter", "API 中转", "AI 中转", "大模型 API", "AI 网关"];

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

async function fromUrlscan(days: number, pages: number): Promise<Set<string>> {
  const out = new Set<string>();
  const key = process.env.URLSCAN_API_KEY;
  for (const title of TITLES) {
    let after = "";
    for (let p = 0; p < pages; p++) {
      const q = encodeURIComponent(`page.title:"${title}" AND date:>now-${days}d`);
      const r = await fetch(`https://urlscan.io/api/v1/search/?q=${q}&size=100${after ? `&search_after=${after}` : ""}`, {
        headers: key ? { "API-Key": key, "user-agent": UA } : { "user-agent": UA },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!r || !r.ok) break;
      const d: any = await r.json();
      for (const it of d.results ?? []) {
        const o = toOrigin(it.page?.domain ?? "");
        if (o && !/^https?:\/\/(\d+\.){3}\d+/.test(o)) out.add(o);
      }
      const last = d.results?.[d.results.length - 1];
      if (!d.has_more || !last?.sort) break;
      after = encodeURIComponent(last.sort.join(","));
      await new Promise((r) => setTimeout(r, 1200)); // 匿名限额友好
    }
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

function parseOffers(pr: any, rate: number): Offer[] {
  const groupRatio: Record<string, number> = pr.group_ratio ?? {};
  const offers: Offer[] = [];
  for (const m of pr.data ?? []) {
    const groups: string[] = m.enable_groups ?? [];
    const gr = groups.length ? Math.min(...groups.map((g) => groupRatio[g] ?? 1)) : 1;
    const kind = m.display_category || (m.supported_endpoint_types ?? []).join(",") || "text";
    const base = { model: String(m.model_name), kind: String(kind), groups, note: String(m.description ?? "").slice(0, 60) };
    const tier = typeof m.billing_expr === "string" ? m.billing_expr.match(/u\("(\w+)"\)\s*\*\s*([\d.]+)/) : null;
    if (m.billing_mode === "tiered_expr" && tier) {
      const unit = ({ video_seconds: "second", video_count: "video", image_count: "image" } as Record<string, string>)[tier[1]] ?? tier[1];
      const usd = Number(tier[2]) * gr;
      offers.push({ ...base, unit, usd, cny: usd * rate });
    } else if (m.quota_type === 1 && m.model_price > 0) {
      const usd = m.model_price * gr;
      offers.push({ ...base, unit: "call", usd, cny: usd * rate });
    } else if (m.model_ratio > 0) {
      const usd = m.model_ratio * 2 * gr;
      offers.push({ ...base, unit: "1M_in", usd, cny: usd * rate, outCny: usd * (m.completion_ratio ?? 1) * rate });
    }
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

  add(await fromUrlscan(days, pages), "urlscan");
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
  for (const scheme of ["https", "http"]) {
    const origin = `${scheme}://${host}`;
    const r = await get(`${origin}/api/status`, Number(arg("fast", "3000"))); // 死站快速放手：吞吐 ≈ 并发 / 平均耗时，死站占槽越久越慢
    if (r) {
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
    }
  }
  return null;
}

async function sweep() {
  const file = process.argv[3];
  if (!file) return console.error("用法: sweep <域名清单，每行一个> [--conc 300] [--shard k/n] [--prefixes www,api,ai,gateway,newapi] [--fast 3000]");
  let hosts = [...new Set(readFileSync(file === "-" ? 0 : file, "utf8").split(/\r?\n/).map((l) => l.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter((h) => h.includes(".")))];
  const sh = arg("shard"); // 多机/分批：--shard 0/4 只处理 index%4==0
  if (sh) { const [k, n] = sh.split("/").map(Number); hosts = hosts.filter((_, i) => i % n === k); }
  // 区文件只有二级域名，中转站多挂在子域名（api./gateway./ai.…）：二级域名只要「有任何响应」就再探这些前缀，死域名不放大
  const prefixes = (arg("prefixes", "www,api,ai,gateway,newapi") ?? "").split(",").filter(Boolean);
  const db = loadDb();
  let done = 0, hit = 0;
  const t0 = Date.now();
  const tick = setInterval(() => { console.error(`  ${done}/${hosts.length} 命中 ${hit} ${(done / ((Date.now() - t0) / 1000)).toFixed(0)}/s`); saveDb(db); }, 15000);
  const record = async (origin: string) => {
    const s = await verify(origin, "sweep", db[origin]);
    // 指纹中但价目不公开（pricing 要登录）：也记一条空报价站，标记需人工拿价
    const rec: Site = s ?? { origin, name: "", version: "", rate: 7.3, register: true, firstSeen: new Date().toISOString(), lastOk: new Date().toISOString(), fails: 0, source: "sweep", offers: [] };
    rec.sources = [...new Set([...(db[origin]?.sources ?? []), "sweep"])];
    db[origin] = rec;
    hit++;
  };
  await pool(hosts, Number(arg("conc", "300")), async (h) => {
    const origin = await fingerprint(h);
    if (origin) await record(origin);
    if (h.split(".").length === 2 && prefixes.length && (origin || (await get(`https://${h}/`, 2500)) || (await get(`http://${h}/`, 2500)))) {
      for (const p of prefixes) {
        const o2 = await fingerprint(`${p}.${h}`);
        if (o2) await record(o2);
      }
    }
    done++;
  });
  clearInterval(tick);
  saveDb(db);
  console.error(`扫 ${hosts.length} 域名，命中 ${hit}，库共 ${Object.keys(db).length} 站（其中价目不公开 ${Object.values(db).filter((x) => !x.offers.length).length}）`);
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

async function main() {
  const cmd = process.argv[2];
  if (cmd === "discover") await discover();
  else if (cmd === "rank") rank();
  else if (cmd === "sweep") await sweep();
  else if (cmd === "coverage") coverage();
  else console.error("用法: sweep <域名清单> | coverage | discover [--days N --pages N --seeds 文件 --crawl] | rank <模型正则> [--kind --unit --top]");
}
main();
