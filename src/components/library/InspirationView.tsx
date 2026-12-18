"use client";

// 「灵感」分面：原画布顶栏「资源库」（提示词库／风格库／镜头词库）与「LoRA」两颗钮并进资料库后的落点。
// 它们都是只读目录，不是用户的资产；点一条＝以超级附件带入当前对话（选取模式下＝勾选），
// 带入后由助理按 context 里的原文使用：提示词／风格／镜头词当文字依据，LoRA 当 loraModelVersionIds。
// 数据源与原面板同源（/api/canvas/prompts、kunpeng 风格库、AID 镜头词库、/api/lora-models），不另造。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLibraryRefIds } from "@/hooks/use-library";
import { KUNPENG_STYLE_ASSETS, KUNPENG_STYLE_CATEGORY_LABELS, buildKunpengStylePrompt, kunpengStyleSummary } from "@/lib/agent/kunpeng-style-assets";
import { LENS_LANGUAGE_GROUP_LABELS, LENS_LANGUAGE_LIBRARY } from "@/lib/media/lens-language-library";
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { toggleLibraryRef } from "@/lib/library/library-store";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { bringIntoChat } from "./library-actions";
import { FilterChip, StatusLine } from "./library-ui";
import { ChipRow, EmptyBlock, HeaderTools, LibSearch, TextRow, Tile, TileGrid, TileMedia } from "./library-kit";

type Section = "prompt" | "style" | "lens" | "lora";
const SECTIONS: ReadonlyArray<[Section, string]> = [
  ["prompt", "提示词"],
  ["style", "风格"],
  ["lens", "镜头词"],
  ["lora", "模型"],
];
const PAGE = 40;

interface PromptItem { id: string; title: string; prompt: string; tags: string[]; source: string }
interface LoraItem { id: string; title: string; thumb: string; versionId: string }

function textRef(key: string, title: string, text: string, kindLabel: string): AgentAssetRefPayload {
  return {
    refId: `inspire:${key}`,
    kind: "asset_item",
    title: `${kindLabel} · ${title}`,
    contextMode: "full",
    promptSnippet: text,
    context: `${kindLabel}「${title}」原文：${text}`,
  };
}

function loraRef(item: LoraItem): AgentAssetRefPayload {
  return {
    refId: `inspire:lora:${item.versionId}`,
    kind: "asset_item",
    title: `模型 · ${item.title}`,
    contextMode: "full",
    mediaType: "image",
    ...(item.thumb ? { url: item.thumb } : {}),
    context: `LoRA 模型「${item.title}」，版本号 ${item.versionId}。生成图片时把它放进 image_generate 的 loraModelVersionIds（一次只能带 1 个）。`,
  };
}

export function InspirationView({ pickerMode, localAttachCount }: { pickerMode: boolean; localAttachCount: number }) {
  const [section, setSection] = useState<Section>("prompt");
  const [keyword, setKeyword] = useState("");
  const [shown, setShown] = useState(PAGE);
  const picked = useLibraryRefIds("inspire:");
  const kw = keyword.trim().toLowerCase();

  useEffect(() => setShown(PAGE), [section, kw]);

  const onPick = (ref: AgentAssetRefPayload) => (pickerMode ? toggleLibraryRef(ref, localAttachCount) : bringIntoChat(ref));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="relative shrink-0 space-y-2.5 px-4 pb-2">
        <HeaderTools>
          <LibSearch value={keyword} placeholder="搜索灵感" label="搜索灵感" onChange={setKeyword} />
        </HeaderTools>
        <ChipRow label="灵感类型">
          {SECTIONS.map(([k, l]) => (
            <FilterChip key={k} active={section === k} onClick={() => setSection(k)}>{l}</FilterChip>
          ))}
        </ChipRow>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {section === "prompt" ? <PromptSection kw={kw} shown={shown} setShown={setShown} picked={picked} pickerMode={pickerMode} onPick={onPick} /> : null}
        {section === "style" ? <StyleSection kw={kw} shown={shown} setShown={setShown} picked={picked} pickerMode={pickerMode} onPick={onPick} /> : null}
        {section === "lens" ? <LensSection kw={kw} shown={shown} setShown={setShown} picked={picked} pickerMode={pickerMode} onPick={onPick} /> : null}
        {section === "lora" ? <LoraSection kw={kw} picked={picked} pickerMode={pickerMode} onPick={onPick} /> : null}
      </div>
    </div>
  );
}

interface SectionProps {
  kw: string;
  shown: number;
  setShown: (n: number) => void;
  picked: ReadonlySet<string>;
  pickerMode: boolean;
  onPick: (ref: AgentAssetRefPayload) => void;
}

function MoreButton({ total, shown, setShown }: { total: number; shown: number; setShown: (n: number) => void }) {
  if (shown >= total) return null;
  return (
    <button
      type="button"
      onClick={() => setShown(shown + PAGE)}
      className="mx-auto mt-3 flex h-11 cursor-pointer items-center rounded-full bg-black/[0.05] px-5 text-ios-subhead font-medium text-black/65 hover:bg-black/[0.08]"
    >
      再看 {Math.min(PAGE, total - shown)} 条（共 {total}）
    </button>
  );
}

function PromptSection({ kw, shown, setShown, picked, pickerMode, onPick }: SectionProps) {
  const [items, setItems] = useState<PromptItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/canvas/prompts");
      const data = (await res.json()) as { success?: boolean; prompts?: PromptItem[]; error?: string };
      if (!res.ok || !data.success || !Array.isArray(data.prompts)) throw new Error(data.error || `HTTP ${res.status}`);
      setItems(data.prompts);
    } catch {
      setError("提示词暂时没加载出来");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const list = useMemo(
    () => (items ?? []).filter((p) => !kw || `${p.title} ${p.prompt} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(kw)),
    [items, kw],
  );
  if (error) return <StatusLine loading={false} error={error} onRetry={() => void load()} />;
  if (items === null) return <StatusLine loading error={null} onRetry={() => void load()} />;
  if (list.length === 0) return <EmptyBlock title="没有符合的提示词" hint="换个关键词试试" />;
  return (
    <div className="flex flex-col gap-2 pt-1">
      {list.slice(0, shown).map((p) => {
        const ref = textRef(`prompt:${p.id}`, toSimplified(p.title), toSimplified(p.prompt), "提示词");
        return <TextRow key={p.id} title={toSimplified(p.title)} body={toSimplified(p.prompt)} picked={picked.has(ref.refId)} selectable={pickerMode} onClick={() => onPick(ref)} dragRef={ref} />;
      })}
      <MoreButton total={list.length} shown={shown} setShown={setShown} />
    </div>
  );
}

function StyleSection({ kw, shown, setShown, picked, pickerMode, onPick }: SectionProps) {
  const [cat, setCat] = useState("");
  const list = useMemo(
    () => KUNPENG_STYLE_ASSETS.filter((s) => (!cat || s.category === cat) && (!kw || `${s.name} ${s.visualDNA}`.toLowerCase().includes(kw))),
    [cat, kw],
  );
  return (
    <div className="space-y-2 pt-1">
      <ChipRow label="风格类别">
        <FilterChip active={!cat} onClick={() => setCat("")}>全部</FilterChip>
        {Object.entries(KUNPENG_STYLE_CATEGORY_LABELS).map(([id, label]) => (
          <FilterChip key={id} active={cat === id} onClick={() => setCat(id)}>{toSimplified(label)}</FilterChip>
        ))}
      </ChipRow>
      {list.length === 0 ? <EmptyBlock title="没有符合的风格" hint="换个关键词试试" /> : null}
      <div className="flex flex-col gap-2">
        {list.slice(0, shown).map((s) => {
          const ref = textRef(`style:${s.id}`, toSimplified(s.name), buildKunpengStylePrompt(s), "风格");
          return <TextRow key={s.id} title={toSimplified(s.name)} body={toSimplified(kunpengStyleSummary(s))} picked={picked.has(ref.refId)} selectable={pickerMode} onClick={() => onPick(ref)} dragRef={ref} />;
        })}
      </div>
      <MoreButton total={list.length} shown={shown} setShown={setShown} />
    </div>
  );
}

function LensSection({ kw, shown, setShown, picked, pickerMode, onPick }: SectionProps) {
  const [group, setGroup] = useState("");
  const groups = useMemo(() => [...new Set(LENS_LANGUAGE_LIBRARY.map((e) => e.group))], []);
  const list = useMemo(
    () => LENS_LANGUAGE_LIBRARY.filter((e) => (!group || e.group === group) && (!kw || `${e.name} ${e.text}`.toLowerCase().includes(kw))),
    [group, kw],
  );
  return (
    <div className="space-y-2 pt-1">
      <ChipRow label="镜头词分类">
        <FilterChip active={!group} onClick={() => setGroup("")}>全部</FilterChip>
        {groups.map((g) => (
          <FilterChip key={g} active={group === g} onClick={() => setGroup(g)}>{toSimplified(LENS_LANGUAGE_GROUP_LABELS[g] ?? g)}</FilterChip>
        ))}
      </ChipRow>
      {list.length === 0 ? <EmptyBlock title="没有符合的镜头词" hint="换个关键词试试" /> : null}
      <div className="flex flex-col gap-2">
        {list.slice(0, shown).map((e) => {
          const ref = textRef(`lens:${e.group}:${e.name}`, toSimplified(e.name), e.text, "镜头词");
          return <TextRow key={`${e.group}:${e.name}`} title={toSimplified(e.name)} body={toSimplified(e.text)} picked={picked.has(ref.refId)} selectable={pickerMode} onClick={() => onPick(ref)} dragRef={ref} />;
        })}
      </div>
      <MoreButton total={list.length} shown={shown} setShown={setShown} />
    </div>
  );
}

function LoraSection({ kw, picked, pickerMode, onPick }: Omit<SectionProps, "shown" | "setShown">) {
  const [items, setItems] = useState<LoraItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const [debounced, setDebounced] = useState(kw);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(kw), 300);
    return () => clearTimeout(t);
  }, [kw]);
  useEffect(() => { setItems([]); setPage(1); }, [debounced]);
  useEffect(() => {
    const mine = ++seq.current;
    const params = new URLSearchParams({ page: String(page), pageSize: "24", sort: "popular" });
    if (debounced) params.set("keyword", debounced);
    setLoading(true);
    setError(null);
    fetch(`/api/lora-models?${params.toString()}`, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<{ items?: LoraItem[]; hasMore?: boolean }>;
      })
      .then((d) => {
        if (seq.current !== mine) return;
        setItems((prev) => (page === 1 ? (d.items ?? []) : [...prev, ...(d.items ?? [])]));
        setHasMore(d.hasMore === true);
      })
      .catch(() => { if (seq.current === mine) setError("模型暂时没加载出来"); })
      .finally(() => { if (seq.current === mine) setLoading(false); });
  }, [page, debounced]);
  return (
    <div className="pt-1">
      <StatusLine loading={loading && items.length === 0} error={error} onRetry={() => setPage((p) => p)} />
      {!loading && !error && items.length === 0 ? <EmptyBlock title="没有符合的模型" hint="换个关键词试试" /> : null}
      <TileGrid>
        {items.map((m) => {
          const ref = loraRef(m);
          return (
            <Tile
              key={m.versionId}
              label={`模型 ${m.title}`}
              title={toSimplified(m.title)}
              picked={picked.has(ref.refId)}
              selectable={pickerMode}
              onClick={() => onPick(ref)}
              media={<TileMedia url={m.thumb} mediaType="image" />}
              dragRef={ref}
            />
          );
        })}
      </TileGrid>
      {hasMore ? (
        <button
          type="button"
          disabled={loading}
          onClick={() => setPage((p) => p + 1)}
          className="mx-auto mt-3 flex h-11 cursor-pointer items-center rounded-full bg-black/[0.05] px-5 text-ios-subhead font-medium text-black/65 hover:bg-black/[0.08] disabled:opacity-50"
        >
          {loading ? "加载中…" : "再看一些"}
        </button>
      ) : null}
    </div>
  );
}
