// 资料库「超级附件」协议（PRD §4.3）：表面是缩略图胶囊，底层是随消息上行的结构化 asset_refs。
//
// 传输：asset_refs 以 [ASSET_REFS_BLOCK]…[/ASSET_REFS_BLOCK] 文本块跟在用户消息尾部
// （与 [ATTACHMENTS_BLOCK] 同惯例，不改网关消息 schema）；气泡渲染时整块摘掉、还原成胶囊。
// 块内是一行说明＋一行 JSON，Agent 读 JSON 即得 refId/kind/url/contextMode 与可反查的指针
// （historyId / sourceSessionId / projectId / nodeId），需要来历时调 asset_inspect_context。
//
// 本档零依赖纯函数，可在 node --test 下直接导入。

export type AssetRefKind =
  | "asset_item"
  | "history_entry"
  | "character_card"
  | "project_shot"
  | "session"
  | "asset_pack";

/** full＝完整上下文（继承来历、原提示词）；media_only＝只把媒体当纯视觉参考。 */
export type AssetContextMode = "full" | "media_only";

export interface AgentAssetRefPayload {
  refId: string;
  kind: AssetRefKind;
  title: string;
  contextMode: AssetContextMode;
  url?: string;
  mime?: string;
  /** 媒体种类，仅供胶囊选图标；不进 Agent 指针也无妨。 */
  mediaType?: "image" | "video" | "audio" | "3d";
  assetPackId?: string;
  historyId?: string;
  sourceSessionId?: string;
  projectId?: string;
  nodeId?: string;
  /** ≤120 字兜底短提示，供首轮快速识别。 */
  promptSnippet?: string;
  /**
   * 来历全文（≤900 字）：原提示词、模型、尺寸/时长、负向词等当时的设定。
   * 发送时才随块上行；contextMode=media_only 时整段丢弃（只当视觉参考）。
   */
  context?: string;
}

/** 单轮携带上限（本机附件 + 创作资产合计，PRD §4.2-4）。 */
export const MAX_TURN_ATTACHMENTS = 10;

const BLOCK_OPEN = "[ASSET_REFS_BLOCK]";
const BLOCK_CLOSE = "[/ASSET_REFS_BLOCK]";
const BLOCK_RE = /\n?\[ASSET_REFS_BLOCK\]([\s\S]*?)\[\/ASSET_REFS_BLOCK\]/;
const BLOCK_RE_GLOBAL = /\n?\[ASSET_REFS_BLOCK\][\s\S]*?\[\/ASSET_REFS_BLOCK\]/g;

const KINDS: ReadonlySet<string> = new Set([
  "asset_item",
  "history_entry",
  "character_card",
  "project_shot",
  "session",
  "asset_pack",
]);

const HEADER =
  "[资产引用] 用户从资料库挑选的素材。full：context 字段即当时的设定，可沿用；kind=session 的旧对话用 asset_inspect_context(sourceSessionId) 读逐字稿。media_only：只当视觉参考。图/视频 url 可直接作 reference_images。";

function clip(s: string | undefined, n: number): string | undefined {
  if (typeof s !== "string") return undefined;
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** 规整一条 ref：补默认值、裁长度、丢掉非法字段。非法（缺 refId/kind）回 null。 */
export function normalizeAssetRef(input: unknown): AgentAssetRefPayload | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  const refId = typeof r.refId === "string" ? r.refId.trim() : "";
  const kind = typeof r.kind === "string" ? r.kind : "";
  if (!refId || !KINDS.has(kind)) return null;
  const out: AgentAssetRefPayload = {
    refId: refId.slice(0, 200),
    kind: kind as AssetRefKind,
    title: clip(typeof r.title === "string" ? r.title : "", 80) ?? "未命名",
    contextMode: r.contextMode === "media_only" ? "media_only" : "full",
  };
  const str = (key: keyof AgentAssetRefPayload, max: number): void => {
    const v = clip(typeof r[key] === "string" ? (r[key] as string) : undefined, max);
    if (v) (out as unknown as Record<string, unknown>)[key] = v;
  };
  str("url", 2000);
  str("mime", 80);
  str("assetPackId", 200);
  str("historyId", 200);
  str("sourceSessionId", 200);
  str("projectId", 200);
  str("nodeId", 200);
  str("promptSnippet", 120);
  str("context", 900);
  const mt = r.mediaType;
  if (mt === "image" || mt === "video" || mt === "audio" || mt === "3d") out.mediaType = mt;
  return out;
}

/** media_only＝只当视觉参考：来历（提示词/设定/指针）一律不上行，Agent 拿不到也无从反查。 */
function stripForMediaOnly(r: AgentAssetRefPayload): AgentAssetRefPayload {
  if (r.contextMode !== "media_only") return r;
  const { context: _c, promptSnippet: _p, historyId: _h, sourceSessionId: _s, projectId: _pr, nodeId: _n, assetPackId: _a, ...rest } = r;
  void _c; void _p; void _h; void _s; void _pr; void _n; void _a;
  return rest;
}

/** 组装尾部块；空数组回空串。最多 MAX_TURN_ATTACHMENTS 条，多的丢弃。 */
export function buildAssetRefsBlock(refs: readonly AgentAssetRefPayload[]): string {
  const clean = dedupeRefs(refs)
    .map((r) => normalizeAssetRef(r))
    .filter((r): r is AgentAssetRefPayload => r !== null)
    .map(stripForMediaOnly)
    .slice(0, MAX_TURN_ATTACHMENTS);
  if (clean.length === 0) return "";
  return `\n${BLOCK_OPEN}\n${HEADER}\n${JSON.stringify(clean)}\n${BLOCK_CLOSE}`;
}

/** 从消息文本摘出 asset_refs 块：返回去块后的正文与解析出的 refs（认不出回空数组，不抛）。 */
export function extractAssetRefs(text: string): { text: string; refs: AgentAssetRefPayload[] } {
  if (typeof text !== "string" || !text.includes(BLOCK_OPEN)) return { text, refs: [] };
  const m = BLOCK_RE.exec(text);
  const refs: AgentAssetRefPayload[] = [];
  if (m) {
    // 说明行本身含「[资产引用]」方括号，JSON 一定在最后一个非空行。
    const jsonLine = m[1].split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
    if (jsonLine.startsWith("[") && jsonLine.endsWith("]")) {
      try {
        const arr = JSON.parse(jsonLine) as unknown;
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const ref = normalizeAssetRef(item);
            if (ref) refs.push(ref);
          }
        }
      } catch {
        /* 解析失败＝当作没有；正文照摘掉 */
      }
    }
  }
  return { text: text.replace(BLOCK_RE_GLOBAL, "").replace(/^\n+/, "").trimEnd(), refs };
}

/** 按 refId 去重，保留先到者。 */
export function dedupeRefs(refs: readonly AgentAssetRefPayload[]): AgentAssetRefPayload[] {
  const seen = new Set<string>();
  const out: AgentAssetRefPayload[] = [];
  for (const r of refs) {
    if (seen.has(r.refId)) continue;
    seen.add(r.refId);
    out.push(r);
  }
  return out;
}

/** 点选切换：在列表里就移除，不在就追加。超上限时不追加并回 full=true 供 UI 温和提示。 */
export function toggleRef(
  list: readonly AgentAssetRefPayload[],
  ref: AgentAssetRefPayload,
  limit: number = MAX_TURN_ATTACHMENTS,
): { list: AgentAssetRefPayload[]; full: boolean } {
  if (list.some((r) => r.refId === ref.refId)) {
    return { list: list.filter((r) => r.refId !== ref.refId), full: false };
  }
  if (list.length >= limit) return { list: [...list], full: true };
  return { list: [...list, ref], full: false };
}

export function setRefContextMode(
  list: readonly AgentAssetRefPayload[],
  refId: string,
  mode: AssetContextMode,
): AgentAssetRefPayload[] {
  return list.map((r) => (r.refId === refId ? { ...r, contextMode: mode } : r));
}

// ─────────────────────────── 来源 → ref 的映射（前端各面板共用）

interface HistoryEntryLike {
  id: string;
  prompt?: string;
  modelId?: string;
  generatedAt?: number;
  workflow?: {
    negativePrompt?: string;
    imageSize?: string;
    aspectRatio?: string;
    outputResolution?: string;
    durationSeconds?: number;
    generateAudio?: boolean;
    styleTemplate?: string;
    seedHint?: string;
    workflowPresetLabel?: string;
  };
  results?: Array<{
    imageUrl?: string | null;
    image?: string | null;
    videoUrl?: string | null;
    audioUrl?: string | null;
    mediaType?: string;
  }>;
}

/** 历史记录里第一个可用产物：视频 > 音频 > 图（与卡片封面口径一致）。 */
export function primaryMedia(entry: HistoryEntryLike): {
  url: string;
  mediaType: "image" | "video" | "audio" | "3d";
} | null {
  for (const r of entry.results ?? []) {
    if (r.videoUrl) return { url: r.videoUrl, mediaType: "video" };
  }
  for (const r of entry.results ?? []) {
    if (r.audioUrl) return { url: r.audioUrl, mediaType: "audio" };
  }
  for (const r of entry.results ?? []) {
    const u = r.imageUrl ?? r.image;
    if (u && !u.startsWith("data:")) return { url: u, mediaType: r.mediaType === "3d" ? "3d" : "image" };
  }
  return null;
}

/** 一条生成记录当时的设定，压成一段人话（≤900 字）：Agent 读它即可「沿用当时设置」。 */
export function historyContextText(entry: HistoryEntryLike): string | undefined {
  const w = entry.workflow ?? {};
  const parts: string[] = [];
  const prompt = clip(entry.prompt, 500);
  if (prompt) parts.push(`提示词：${prompt}`);
  const neg = clip(w.negativePrompt, 120);
  if (neg) parts.push(`避免：${neg}`);
  if (entry.modelId) parts.push(`模型：${entry.modelId}`);
  const size = w.imageSize ?? w.outputResolution;
  if (size) parts.push(`尺寸/分辨率：${size}`);
  if (w.aspectRatio) parts.push(`比例：${w.aspectRatio}`);
  if (typeof w.durationSeconds === "number") parts.push(`时长：${w.durationSeconds}秒`);
  if (typeof w.generateAudio === "boolean") parts.push(`带音频：${w.generateAudio ? "是" : "否"}`);
  const style = w.styleTemplate ?? w.workflowPresetLabel;
  if (style) parts.push(`风格：${style}`);
  if (w.seedHint) parts.push(`种子：${w.seedHint}`);
  if (typeof entry.generatedAt === "number") parts.push(`生成于：${new Date(entry.generatedAt).toISOString().slice(0, 10)}`);
  return parts.length ? parts.join("；").slice(0, 900) : undefined;
}

export function refFromHistoryEntry(entry: HistoryEntryLike): AgentAssetRefPayload {
  const media = primaryMedia(entry);
  const prompt = clip(entry.prompt, 120);
  const context = historyContextText(entry);
  return {
    refId: `history:${entry.id}`,
    kind: "history_entry",
    title: clip(entry.prompt, 24) ?? "生成记录",
    contextMode: "full",
    historyId: entry.id,
    ...(media ? { url: media.url, mediaType: media.mediaType } : {}),
    ...(prompt ? { promptSnippet: prompt } : {}),
    ...(context ? { context } : {}),
  };
}

export function refFromCharacterCard(card: {
  id: string;
  name: string;
  imageUrl?: string | null;
  summary?: string | null;
}): AgentAssetRefPayload {
  const snippet = clip(card.summary ?? undefined, 120);
  return {
    refId: `character:${card.id}`,
    kind: "character_card",
    title: `角色 · ${card.name}`,
    contextMode: "full",
    ...(card.imageUrl ? { url: card.imageUrl, mediaType: "image" as const } : {}),
    ...(snippet ? { promptSnippet: snippet, context: clip(card.summary ?? undefined, 900) ?? snippet } : {}),
  };
}

export function refFromSession(s: { id: string; title: string }): AgentAssetRefPayload {
  return {
    refId: `session:${s.id}`,
    kind: "session",
    title: `对话 · ${clip(s.title, 20) ?? "未命名"}`,
    contextMode: "full",
    sourceSessionId: s.id,
  };
}

export function refFromProject(p: { id: string; title: string }): AgentAssetRefPayload {
  return {
    refId: `project:${p.id}`,
    kind: "project_shot",
    title: `作品 · ${clip(p.title, 20) ?? "未命名"}`,
    contextMode: "full",
    projectId: p.id,
  };
}

export function refFromPack(p: { id: string; title: string; digest?: string | null }): AgentAssetRefPayload {
  const snippet = clip(p.digest ?? undefined, 120);
  return {
    refId: `pack:${p.id}`,
    kind: "asset_pack",
    title: `合集 · ${clip(p.title, 20) ?? "未命名"}`,
    contextMode: "full",
    assetPackId: p.id,
    ...(snippet ? { promptSnippet: snippet } : {}),
  };
}
