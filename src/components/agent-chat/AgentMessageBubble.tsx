"use client";

import { memo, useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from "react";
import { Brain, Check, ChevronDown, Copy, Navigation } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentAssistantTextItem, AgentSteerStatus, AgentUserTurnItem } from "@/lib/agent/agent-chat-types";
import { parseUserAttachmentBlock, AgentAttachmentCards } from "./AgentAttachmentCards";
import { extractAssetRefs } from "@/lib/library/asset-ref";
import { LibraryRefBadges } from "@/components/library/LibraryRefBadges";
import { AgentMarkdown } from "./AgentMarkdown";
import { useAgentChatSend } from "./agent-chat-send-context";
import { useHideAgentReasoning } from "@/lib/agent/agent-display-preferences";

/**
 * REQ-D2：steer 状态 → 人话（与网关 steer-core.ts 的 SteerStatus 值域一一对应）。
 * 六态都必须说清「生效了没有」：queued=还没生效（本回合结束后生效），
 * injected=本回合内已生效，applied=下一回合已生效，aborted/failed=没生效，
 * uncertain（D2b）=**不知道**（投递已发出但没等到确认，网关永不自动重发）——
 * 不能说成「未生效」（那是假话：可能已经送达），更不能说成已生效。
 * position 只在排队时带来「你是第几条」的信息。
 *
 * 文案落点刻意留在本函数（既有 steer 徽章的唯一取用口，五态本来就住这里）；
 * src/lib/ui-strings.ts 是 D4 另有归属的档案，本刀不动它。
 */
function steerStatusLabel(status: AgentSteerStatus, position?: number): string {
  switch (status) {
    case "queued":
      return `引导已排队${typeof position === "number" ? `（第 ${position} 条）` : ""}·本回合结束后生效`;
    case "injected":
      return "引导已注入本回合";
    case "applied":
      return "引导已生效";
    case "aborted":
      return "引导已中止（未生效）";
    case "failed":
      return "引导未能送达（未生效）";
    case "uncertain":
      return "引导未确认（未重送）";
  }
}

export interface AgentMessageBubbleProps {
  item: AgentUserTurnItem | AgentAssistantTextItem;
  /** 当前会话 id：附件卡铸读取票用。缺省时附件全部降级成文档式卡。 */
  sessionId?: string | null;
}

/** prefers-reduced-motion：串流游标闪烁与入场动画都关掉，避免晕动。 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * 思考行的「思考了什么」：取模型自己写的最后一个 **标题**，没有标题取首句。
 * 只收中文（至少 4 个汉字）；英文摘要不硬塞进中文界面，回落到秒数。
 */
export function reasoningGist(reasoning: string): string | undefined {
  const lines = reasoning.split("\n").map((l) => l.trim()).filter(Boolean);
  const titles = lines.map((l) => /^(?:\*\*(.+?)\*\*|#{1,4}\s+(.+))$/.exec(l)).filter((m) => m !== null);
  const last = titles[titles.length - 1];
  const raw = last
    ? (last[1] ?? last[2] ?? "")
    : (lines[0] ?? "").replace(/^(?:(?:好的?|嗯+|好吧|首先|现在)[，,、。\s]+)+/, "").split(/[。！？!?；;：:，,]/)[0];
  const clean = raw.replace(/[*`#>]/g, "").trim();
  if ((clean.match(/[\u4e00-\u9fff]/g)?.length ?? 0) < 4) return undefined;
  return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean;
}

function AgentMessageBubbleComponent({ item, sessionId }: AgentMessageBubbleProps) {
  const isUser = item.kind === "user";
  const reducedMotion = usePrefersReducedMotion();
  const hideReasoning = useHideAgentReasoning();
  // 面板既有发送通道（OpenUI 的 @ToAssistant 用）；未接线时为 undefined。
  const agentSend = useAgentChatSend();

  // 罪状 1：用户消息里的 [ATTACHMENTS_BLOCK] 不再以裸文本示人——正文摘干净，
  // 附件解析成微信式卡片渲染在正文下方。没有区块时解析原样放行，一字不动。
  // 资料库超级附件（[ASSET_REFS_BLOCK]）先摘：气泡里还原成胶囊，不露结构化文本。
  const assetRefsParsed = isUser ? extractAssetRefs(item.text) : null;
  const userParsed = isUser ? parseUserAttachmentBlock(assetRefsParsed?.text ?? item.text) : null;
  const hasAttachments = userParsed !== null && userParsed.refs.length > 0;
  const libraryRefs = assetRefsParsed?.refs ?? [];
  const displayText = userParsed !== null ? userParsed.cleanText : item.text;

  // 文案（2026-09-20）：已结算＝「已思考 · N 秒」，还在想＝「正在思考…」，
  // 无计时资料＝「已思考」——见下方 reasoningLabel。
  // 单一 write path 语义不变：open 受控于 state（初值＝是否串流中），使用者点 summary
  // 造成的 toggle 由下面 handler 回写，之后串流 delta 更新或父层 re-render 只会
  // 照著这个值渲染，不会把它打回收合——手动展开／收合优先于任何自动行为。
  // 2026-09-27 暴君裁定 supersede：思考中展开、结算后自动收合成「已思考 · N 秒」
  // 一行（展开的内部推理占半屏）。使用者一旦手动点过 summary，自动收合就不再介入。
  const reasoningStreaming = item.kind === "assistant" && item.streaming === true;
  const [reasoningOpen, setReasoningOpen] = useState(reasoningStreaming);
  const reasoningTouched = useRef(false);
  useEffect(() => {
    if (!reasoningStreaming && !reasoningTouched.current) setReasoningOpen(false);
  }, [reasoningStreaming]);

  // 思维链一键复制：summary 上的按钮要 preventDefault，否则点击会顺带收合 details。
  const [reasoningCopied, setReasoningCopied] = useState(false);
  const copyReasoning = async (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (item.kind !== "assistant" || !item.reasoning) return;
    try {
      await navigator.clipboard.writeText(item.reasoning);
      setReasoningCopied(true);
      setTimeout(() => setReasoningCopied(false), 1500);
    } catch {
      // clipboard 不可用（非安全上下文）时静默失败，用户仍可手动选取复制。
    }
  };

  // details 的 toggle 是唯一写入口：使用者按 summary 造成的开／关在这里被记下来。
  const onReasoningToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const next = e.currentTarget.open;
    setReasoningOpen((prev) => (prev === next ? prev : next));
  };

  // 思维链收合行文案（2026-09-20 真功能，对齐预览承诺的「已思考 · N 秒」）：
  //   已结算（reasoningMs 有值）→ N 秒，至少 1 秒（瞬时完成也说「1 秒」，
  //     不吐「0 秒」这种像坏掉的数字）；
  //   还在想（streaming 且未结算）→ 正在思考…；
  //   其余（已完成但没有计时资料，例如历史回放重建的条目）→ 已思考，不编秒数。
  // 只是一个字串，渲染在同一颗 span 里，触控区／chevron／copy 按钮都不动。
  const reasoningMs = item.kind === "assistant" ? item.reasoningMs : undefined;
  const gist = item.kind === "assistant" && item.reasoning ? reasoningGist(item.reasoning) : undefined;
  const reasoningLabel =
    item.kind === "assistant" && item.streaming && reasoningMs === undefined
      ? "正在思考…"
      : gist !== undefined
        ? `思考了 ${gist}`
        : reasoningMs !== undefined
          ? `思考了 ${Math.max(1, Math.round(reasoningMs / 1000))} 秒`
          : "思考过";
  // 只有思考、没有正文的条目＝一行工具行：不撑空白占位行（那是思考行下方大空隙的来源）。
  const thoughtOnly = item.kind === "assistant" && Boolean(item.reasoning) && !hideReasoning && !displayText.trim();

  // 保留推理数据和全部 hooks；纯推理条目隐藏后不留下气泡占位。
  if (hideReasoning && item.kind === "assistant" && item.reasoning && !displayText.trim()) return null;
  if (item.kind === "assistant" && !item.streaming && !item.reasoning && !displayText.trim()) return null;

  return (
    <div
      className={cn("agent-rise flex w-full", isUser ? "justify-end" : "justify-start")}
      style={reducedMotion ? { animation: "none" } : undefined}
    >
      <div
        className={cn(
          // min-w-0 + overflow-wrap:anywhere：长 URL／程式码／JSON 在气泡内换行，不横向溢出。
          // 助理条目（正文与思维链）一律占满整行，与工具卡／出图卡同宽：85% 上限会让
          // 长文提早折行、右侧空出一条，画面像卡片没排满。用户气泡维持 85%——右对齐的
          // 短气泡才是对话的视觉语言。
          // 助理正文走 Markdown 渲染，版式由块级元素接管，不用 pre-wrap。
          // agent-turn-text：手机正文阶梯锚点（agent-chat.css ≤639.98px → 17px/25px），
          // 桌面 text-[0.9375rem]/leading 一律不动。
          "agent-turn-text min-w-0 break-words [overflow-wrap:anywhere] text-[0.9375rem]",
          item.kind === "user" ? "whitespace-pre-wrap max-w-[85%]" : "w-full",
          isUser
            ? "ml-auto rounded-[20px] rounded-br-[6px] lg-float px-3.5 py-2.5 text-foreground leading-[1.45]"
            : "text-foreground leading-[1.55]",
        )}
      >
        {/* 思维链默认收合（09-20 Grok 骨架落地），手动 toggle 优先于任何自动行为
            （write path 语义见上方 reasoningOpen）。open 一律由 state 给值——
            条件式会让「串流结束」这类 prop 变化重新决定开关，把使用者展开的
            区块又收回去。 */}
        {item.kind === "assistant" && item.reasoning && !hideReasoning ? (
          <details
            className={cn(!thoughtOnly && "mb-1.5", "[&_.brain-chevron]:transition-transform [&[open]>.brain-summary_.brain-chevron]:rotate-180")}
            open={reasoningOpen}
            onToggle={onReasoningToggle}
          >
            {/* 触控目标 ≥44px：行动端没有 hover，摘要行要按得到（详情由内部 span 撑高）。
                select-none 只锁摘要行（避免拖选时把「思考过程」标签一起圈走），
                展开后的思维链内容可自由选取复制。 */}
            <summary onClick={() => { reasoningTouched.current = true; }} className="brain-summary agent-tool-row block min-h-11 cursor-pointer touch-manipulation select-none [-webkit-tap-highlight-color:transparent]">
              <span className="agent-tool-row flex min-h-11 items-center gap-2 text-ios-footnote font-medium text-muted-foreground">
                <Brain className="h-3.5 w-3.5 shrink-0 text-foreground/40" aria-hidden="true" />
                <span className="min-w-0 truncate">{reasoningLabel}</span>
                <ChevronDown className="brain-chevron h-3.5 w-3.5 shrink-0 text-foreground/35" aria-hidden="true" />
                <button
                  type="button"
                  onClick={copyReasoning}
                  aria-label="复制思考过程"
                  title="复制思考过程"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-foreground/40 transition-colors hover:bg-black/[0.06] hover:text-foreground/70 active:scale-95"
                >
                  {reasoningCopied ? (
                    <Check className="h-3.5 w-3.5 text-ios-green" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </span>
            </summary>
            <div className="lg-float mt-1 whitespace-pre-wrap break-words rounded-[14px] px-3 py-2.5 text-ios-footnote leading-[1.6] text-muted-foreground [overflow-wrap:anywhere]">
              {item.reasoning}
            </div>
          </details>
        ) : null}
        {/* 空文本时用零宽空格撑住气泡高度，避免 streaming 首帧内容突跳。
            助理正文走 Markdown 渲染（表格/粗体/列表/代码块；图片直链转缩略图、
            行内代码弱化——罪状 3/9）；用户气泡保持纯文本原样。 */}
        {thoughtOnly ? null : displayText ? (
          item.kind === "assistant" ? (
            <AgentMarkdown text={displayText} isStreaming={item.streaming} onSend={agentSend} />
          ) : (
            displayText
          )
        ) : (
          "​"
        )}
        {/* REQ-D2：回合中追加的指引（steer）状态徽章。
            状态值域的权威是网关的 steer.status 帧（agent-chat-types 的
            AGENT_STEER_STATUSES），这里只翻译成人话——「排队中·本回合结束后生效」
            与「已注入本回合」必须一眼分得开，不许把排队说成已生效。 */}
        {item.kind === "user" && item.steer ? (
          <span
            data-steer-status={item.steer.status}
            className={cn(
              "mt-1.5 flex items-center gap-1 text-[0.75rem] leading-[1.4]",
              item.steer.status === "injected" || item.steer.status === "applied"
                ? "text-ios-green"
                : item.steer.status === "aborted" || item.steer.status === "failed"
                  ? "text-ios-red/80"
                  : item.steer.status === "uncertain"
                    ? // D2b：未确认既不是成功也不是失败（橙＝需要注意的未知），
                      // 文案「未确认（未重送）」承担全部语义，颜色只做视觉分级。
                      "text-ios-orange"
                    : "text-foreground/45",
            )}
          >
            <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
            {steerStatusLabel(item.steer.status, item.steer.position)}
          </span>
        ) : null}
        {/* 附件卡（罪状 1）：只在解析出附件时渲染，纯文本消息零开销。 */}
        {hasAttachments && <AgentAttachmentCards refs={userParsed.refs} sessionId={sessionId} />}
        {libraryRefs.length > 0 && <LibraryRefBadges refs={libraryRefs} />}
        {/* 串流中的打字光标。纯视觉提示，屏读器宣告由 AgentChatPanel 的
            role="status" 区域负责。
            2026-09-20 修：仅在有「可读正文」时渲染——模型首个 delta 常常只是
            "\n" 或空白，旧条件（length > 0）照样放行，画面上就是一个孤零零的
            游标在奇怪的位置闪；改看 trim() 后长度，白字元撑不出游标。 */}
        {item.kind === "assistant" && item.streaming && displayText.trim().length > 0 && (
          <span
            className="agent-caret"
            aria-hidden="true"
            style={{
              // 游标不破行：0 宽 inline-block 永不触发换行，改用 outline 画出 2px 游标，
              // 紧贴最后一个字——长串流中游标不会孤零零掉去下一行行首。
              width: 0,
              marginLeft: 0,
              background: "transparent",
              outline: "2px solid currentColor",
              outlineOffset: 0,
              ...(reducedMotion ? { animation: "none" } : {}),
            }}
          />
        )}
      </div>
    </div>
  );
}

export const AgentMessageBubble = memo(AgentMessageBubbleComponent);
