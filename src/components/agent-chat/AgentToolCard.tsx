"use client";

import { memo, useState, type ComponentType, type ReactNode } from "react";
import {
  Bot,
  Check,
  Clapperboard,
  Coins,
  FileWarning,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Lock,
  Search,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentToolAuthScope, AgentToolCallItem } from "@/lib/agent/agent-chat-types";
import { taskStatusTone } from "@/lib/agent/agent-task-status";
import { classifiedErrorStatus, sanitizeDisplayError } from "@/lib/agent/agent-error-status";
import { AgentParamDisclosure } from "./AgentParamDisclosure";

export interface AgentToolCardProps {
  item: AgentToolCallItem;
  /**
   * 本机档案授权回传（缺陷 C）：使用者点选三选一后，带 scope＋root 走授权。
   * 未接线时按钮保持 disabled（与 imageActions 同款渐进增强契约）。
   */
  onAuthorize?: (scope: AgentToolAuthScope, root?: string) => void | Promise<void>;
}

type RowIcon = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/* ─────────────────── 工具类型图标（2026-09-20 对版预览） ───────────────────
 *
 * 行首那个图标说「这是哪一类动作」（工具类型），不再兼职说状态：
 * 状态只由行尾的 Loader2/Check + 状态词承担（见 STATUS_META）。
 * 两件事挤进同一个图标＝使用者分不出「跑完了」和「这是搜寻工具」。
 *
 * 判定顺序＝优先序，第一个命中者胜出；全表挑不到就 Wrench（不假造类型）。
 */

/**
 * 内建工具的精确映射：这些 id 太短，片段规则会互相误吃
 * （todoread 含 read、image_edit 含 edit），所以精确点名。
 */
const TOOL_ROW_EXACT: Record<string, RowIcon> = {
  bash: Wrench, // 终端命令
  read: Search, // 读取文件：检索既有内容
  write: LayoutGrid, // 写入文件：落到画布/文件面
  edit: LayoutGrid,
  glob: Search,
  grep: Search,
  ls: Search,
  webfetch: Search,
  fetch: Search,
  patch: LayoutGrid,
  todowrite: LayoutGrid,
  todoread: LayoutGrid,
  task: Bot, // 派发子任务＝子代理族
};

/** 片段规则（依 TOOL_TITLES 表里的工具族命名）。 */
const TOOL_ROW_RULES: Array<{ match: RegExp; Icon: RowIcon }> = [
  { match: /subagent/, Icon: Bot }, // 子代理派遣/状态
  { match: /quote|price|coin|cost|billing/, Icon: Coins }, // 报价/单价/计费
  // 影片/剪辑/时间线：keyframe_render 这类「渲染」也归影片族判在前面。
  { match: /video|film|trailer|keyframe|last_frame|timeline|editing|movie|clip/, Icon: Clapperboard },
  // 音乐/语音/3D 脚本：也是「生成」，但生成的不是图，先判掉免得被图像族吃掉。
  { match: /music|audio|tts|speak|voice|sound|blender|gltf/, Icon: Wrench },
  // 研究/理解/检索/审查：找既有信息，不产出新资产。
  { match: /search|grep|glob|read|fetch|web|doc|vision|bible|script|story|asset|provenance|evidence|audit|qc|consistency|analyze|inspect|lint|find/, Icon: Search },
  // 画布/工作流/导演台：节点式操作面。判在图像族前面，因为
  // canvas_create_generation_flow、workflow_generate 这类 id 也含「生成」。
  { match: /canvas|workflow|director/, Icon: LayoutGrid },
  // 生图/图片处理。
  { match: /image|img|photo|picture|generat|render|repair|upscale|remove|tryon|garment|product|aspect|reflow|moodboard|emotion|sketch|style|character|cast|canonical|scene|shot|cover/, Icon: ImageIcon },
  // 写回面：写在图像族后面，让 image_edit 先被判成生图。
  { match: /node|layout|draw|write|edit|patch|apply|connect|rerun/, Icon: LayoutGrid },
];

/**
 * 工具 id → 行首类型图标（纯函数，可测）。
 * 认不出来的一律 Wrench：图标准确性比「看起来有个性」重要。
 */
export function toolRowIcon(tool: string): RowIcon {
  const id = tool.trim().toLowerCase();
  const exact = TOOL_ROW_EXACT[id];
  if (exact !== undefined) return exact;
  for (const rule of TOOL_ROW_RULES) {
    if (rule.match.test(id)) return rule.Icon;
  }
  return Wrench;
}

interface ToolRowStatusMeta {
  /** 行尾状态词（对版预览语汇：运行中… / 完成 / 失败）。 */
  word: string;
  /** 状态词着色：运行＝ios-blue、完成＝灰、失败＝唯一红。 */
  wordTone: string;
  /** 状态图标（缺席＝纯状态词，例如失败）。 */
  Icon?: RowIcon;
  iconTone?: string;
}

// 状态语义（进行中/失败/是否终态）仍查 agent-task-status.ts 单一语义表；
// 这里的字面词与着色是行尾的展示层。
// 「已完成」不再上车：工具行说的是这一刻在不在跑/跑完没有，不是工单状态。
const STATUS_META: Record<AgentToolCallItem["status"], ToolRowStatusMeta> = {
  running: { word: "运行中…", wordTone: "text-ios-blue", Icon: Loader2, iconTone: "text-ios-blue/70" },
  // 中继态：任务已提交、成品未到（artifact_pending）。金色胶囊已下线（0920 裁定），
  // pending 与 running 同为「还在跑」：ios-blue 转圈，等 image/video/audio.done
  // 或 image.failed 才转 ok/failed。
  pending: { word: "运行中…", wordTone: "text-ios-blue", Icon: Loader2, iconTone: "text-ios-blue/70" },
  ok: { word: "完成", wordTone: "text-foreground/45", Icon: Check, iconTone: "text-ios-green" },
  // 失败没有状态图标：红色状态词 + 行下的错误原文（error）已经说清楚，
  // 再来一个红叉是同一句话说三遍。
  failed: { word: "失败", wordTone: "text-ios-red" },
  // 需要授权（缺陷 C）：action 态——不是成功也不是失败。锁图标（不转圈）＋蓝字，
  // 卡片下方列出三选一供点击；绝不显示「完成」。
  needs_auth: { word: "需要授权", wordTone: "text-ios-blue", Icon: Lock, iconTone: "text-ios-blue/70" },
};

/** 展示用的金币数：整数原样，浮点去掉多余尾巴。 */
function formatCoins(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * 工具名 → 人话标题（F2）。画面上不许出现 `subagent_dispatch` 这种函数名：
 * 那是 debug 视图的语言，不是给用户的。未知工具原样回落工具名 —— 不假造名字。
 * 原始函数名不消失，只是收进展开抽屉（AgentParamDisclosure 的 toolName）。
 */
const TOOL_TITLES: Record<string, string> = {
  // ── 内建 ──
  bash: "终端命令",
  read: "读取文件",
  write: "写入文件",
  edit: "修改文件",
  glob: "查找文件",
  grep: "搜索内容",
  ls: "列出目录",
  webfetch: "抓取网页",
  fetch: "抓取网页",
  todowrite: "更新任务清单",
  todoread: "查看任务清单",
  question: "向你提问",
  local_files: "读取本机文件",
  local_files_authorize: "授权本机文件",
  skill: "载入技能",
  task: "派发子任务",
  patch: "应用补丁",
  invalid: "invalid",
  // ── 子代理 ──
  subagent_dispatch: "派遣子代理",
  subagent_status: "查看子代理状态",
  // ── 研究与理解 ──
  search_web: "搜索网络",
  vision_analyze: "分析图片",
  doc_struct: "解析文档结构",
  world_bible_extract: "提取世界观设定",
  script_scene_parse: "解析剧本分场",
  storyboard_qc_17: "分镜 17 项体检",
  story_sequence_consistency: "故事连贯性检查",
  // ── 生图与图片处理 ──
  image_generate: "生成图片",
  image_edit: "编辑图片",
  image_upscale: "放大图片",
  image_upload: "上传图片",
  image_get_result: "取回图片结果",
  image_quote: "查询图片单价",
  quote_bundle: "整包报价",
  background_remove: "抠图去背",
  upscale_audit: "放大质量审查",
  canvas_generate_image: "画布生图",
  canvas_get_state: "读取画布",
  canvas_apply_ops: "套用画布操作",
  canvas_create_generation_flow: "建立生成流程",
  product_conditioned_generation: "商品条件生图",
  product_lock: "锁定商品",
  virtual_tryon: "虚拟试穿",
  garment_extract: "提取服装",
  garment_dna_lock: "锁定服装特征",
  model_identity_lock: "锁定模特形象",
  hand_contact_repair: "手部接触修复",
  scene_pack_batch: "场景批量生成",
  shot_grid_batch: "分镜格批量生成",
  style_aligned_batch: "风格对齐批量生成",
  style_dna_extract: "提取风格特征",
  style_anchor_sref: "风格锚定（sref）",
  sketch_lock: "锁定线稿",
  cast_asset_lock: "锁定角色资产",
  canonical_key_art_lock: "锁定主视觉",
  character_dna_turnaround: "角色四视图",
  moodboard_diverge_converge: "情绪板发散收敛",
  emotion_board_matrix: "情绪板矩阵",
  outlier_audit_regenerate: "离群图筛查与重生",
  aspect_reflow: "多画幅矩阵重排",
  multi_aspect_reflow: "多画幅重排",
  platform_reflow: "平台规格适配",
  // ── 影片 ──
  video_quote: "查询视频单价",
  video_upload: "上传视频",
  last_frame_video_chain: "首尾帧续接视频",
  keyframe_render: "生成关键帧",
  // ── 音乐与语音 ──
  music_gen: "生成音乐",
  tts_speak: "语音合成",
  audio_first_timeline: "音频优先时间线",
  // ── 剪辑与时间线 ──
  timeline_query: "读取时间线",
  timeline_ops: "时间线操作",
  timeline_rhythm: "时间线节奏分析",
  timeline_style: "时间线风格与字幕",
  timeline_mix: "时间线混音",
  timeline_master: "导出时间线母版",
  timeline_lint: "时间线体检",
  timeline_restore: "还原时间线版本",
  editing_manifest: "生成剪辑清单",
  // ── 工作流 ──
  workflow_start: "启动工作流",
  workflow_add_node: "新增节点",
  workflow_connect: "连接节点",
  workflow_disconnect: "断开连接",
  workflow_update_node: "更新节点",
  workflow_rerun_node: "重跑节点",
  workflow_generate: "执行节点生成",
  workflow_status: "查看工作流状态",
  // ── 3D／Blender／导演台 ──
  blender_exec: "执行 Blender 脚本",
  blender_render: "Blender 渲染",
  blender_export_gltf: "导出 glTF 模型",
  director_get_state: "读取导演台",
  director_propose_plans: "提出布景方案",
  director_apply_proposal: "套用方案",
  director_manage_plan: "管理方案",
  director_manage_shot: "管理镜头",
  director_manage_group: "管理群组",
  director_create_element: "新增元素",
  director_update_element: "更新元素",
  director_delete: "删除元素",
  director_select: "选中元素",
  director_transport: "播放控制",
  director_set_lock: "锁定设置",
  director_set_camera_keyframe: "设镜头关键帧",
  director_set_motion_keyframe: "设动态关键帧",
  director_upsert_action: "更新分镜动作",
  director_project_control: "项目控制",
  director_prepare_export: "准备导出",
  director_capture_previz: "截预演关键帧",
  // ── 资产与交付 ──
  asset_search: "搜索资产",
  asset_get: "读取资产",
  asset_activate: "启用资产",
  asset_provenance_archive: "资产溯源归档",
  delivery_assets: "聚合成交付包",
  detail_page_manifest: "生成详情页排版",
  detail_page_evidence_map: "卖点找图内证据",
  exhibition_delivery_manifest: "展陈交付清单",
  run_py: "运行 Python 脚本",
};

export function toolDisplayName(tool: string): string {
  return TOOL_TITLES[tool] ?? tool;
}

/**
 * 工具卡标题＝模型自己写的「现在在做什么」（args 里的 activity，网关排在摘要最前，
 * 被截断也读得到）。没写才回落到按类型起的固定名。
 */
export function toolActivityLabel(argsSummary: string | undefined): string | undefined {
  if (!argsSummary) return undefined;
  const m = /^\s*\{\s*"activity"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(argsSummary);
  if (!m) return undefined;
  let v = m[1];
  try { v = JSON.parse(`"${m[1]}"`) as string; } catch { /* 保留原样 */ }
  v = v.replace(/\s+/g, " ").trim();
  return v.length > 0 ? v.slice(0, 40) : undefined;
}

/**
 * 参数摘要的人话预览（F2）：只挑「人能读懂」的白名单栏位（子任务标签、
 * 命令、路径、关键词…），挑不到就回 undefined —— 默认渲染绝不把 raw JSON
 * 或半截 `{"async":false…` 端到用户面前。完整 JSON 收进展开抽屉。
 */
export function toolArgPreview(args: string): string | undefined {
  const t = args.trim();
  if (t.length === 0) return undefined;
  const humanize = (v: string): string | undefined => {
    const s = v.replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\s+/g, " ").trim();
    return s.length > 0 ? s : undefined;
  };
  let obj: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(t);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>;
  } catch {
    // 被网关截断的半截 JSON（补了省略号）：下面用白名单栏位做宽松提取。
  }
  if (obj) {
    for (const key of ["label", "command", "filePath", "file_path", "pattern", "query", "url", "prompt", "description"]) {
      const v = obj[key];
      if (typeof v === "string") {
        const s = humanize(v);
        if (s !== undefined) return s;
      }
    }
    return undefined; // 只有布林/数字/巢状等没人话的栏位：不显示 raw JSON。
  }
  if (t.startsWith("{")) {
    // 半截 JSON：只从白名单栏位里摘一段人能读的值，绝不显示 JSON 片段本身。
    // 收尾引号可缺（网关截断可能正好切在字符串中间）。
    const m = /"(label|command|filePath|file_path|pattern|query|url|prompt|description)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(t);
    if (m) return humanize(m[2]);
    return undefined;
  }
  return humanize(t.split("\n")[0]);
}

const AUTH_SCOPE_LABELS: Record<AgentToolAuthScope, string> = {
  once: "允许一次",
  session: "本会话允许此目录",
  permanent: "永久允许（加入本机授权清单）",
};

function AgentToolCardComponent({ item, onAuthorize }: AgentToolCardProps) {
  const status = STATUS_META[item.status];
  const running = item.status === "running";
  // 图标转圈：running（工具自身在执行）与 pending（任务已提交、成品在路上）
  // 都是「还在跑」，都转 —— 停在静止图标上等于谎报已结束。转不转由语义表的
  // pending 色调（进行中）裁决，不再各自字面比较。
  // needs_auth 例外：它是 action 态（等用户选），不是还在跑，锁图标不转圈。
  const spinning = taskStatusTone(item.status).tone === "pending" && item.status !== "needs_auth";
  // 执行中进度：只有 running 且网关回了 tool.progress 才有。终态后忽略（不冒充还在跑）。
  // pending 没有进度帧（进度是工具内部的计数，提交出去后由成品事件定案），不得假造。
  const progress = running ? item.progress : undefined;
  const pct = progress ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  // F2：默认渲染只有人话——人话标题；函数名与完整参数进展开抽屉。
  const displayName = toolActivityLabel(item.argsSummary) ?? toolDisplayName(item.tool);
  const ToolIcon = toolRowIcon(item.tool);
  const StatusIcon = status.Icon;
  // 授权三选一：按下后短转圈，防连点／防重复授权。
  const [authBusy, setAuthBusy] = useState<AgentToolAuthScope | null>(null);
  const options = item.authorization?.options ?? [];
  // 没有参数 = 没有抽屉。这时候已结算的币数仍然要看得见：网关可能把
  // tool.invoke 弄丢（只补发 tool.result），花出去的钱不许凭空消失。
  const panelMounted = item.argsSummary !== undefined;
  const nakedCost = !panelMounted && item.costCoins !== undefined ? item.costCoins : undefined;
  // 已分类的上游错误（gateway error.code）→ 状态位文案；未分类回 null 照旧展示原文字。
  const errorStatus = classifiedErrorStatus(item.errorCode);

  // 工具行（2026-09-20 Grok 级无底色细行）：类型图标 + 人话标题（截断吃满剩余
  // 宽度）+ 右端状态（Loader2/Check + 状态词）。无参数可展开时行不当按钮
  // （render div）；有参数时整行是 AgentParamDisclosure 的触发器（点行展开）。
  const renderRow = (api: { open: boolean; toggle?: () => void }): ReactNode => {
    const content = (
      <>
        <ToolIcon className="h-3.5 w-3.5 shrink-0 text-foreground/40" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-ios-footnote text-foreground/60">
          {displayName}
        </span>
        {nakedCost !== undefined && (
          <span className="flex shrink-0 items-center gap-1 text-ios-footnote tabular-nums text-muted-foreground">
            <Coins className="h-3 w-3" aria-hidden="true" />
            {formatCoins(nakedCost)} 币
          </span>
        )}
        {StatusIcon !== undefined && (
          <StatusIcon
            className={cn("h-3.5 w-3.5 shrink-0", spinning && "animate-spin", status.iconTone)}
            aria-hidden="true"
          />
        )}
        {/* 状态词（无胶囊）：whitespace-nowrap 保证不被长工具名挤出行
            （工具名那一侧自己 truncate 让位）。 */}
        <span
          className={cn(
            "shrink-0 whitespace-nowrap text-ios-footnote tabular-nums",
            status.wordTone,
          )}
        >
          {status.word}
        </span>
      </>
    );
    if (api.toggle === undefined) {
      return (
        <div className="agent-tool-row flex min-h-11 w-full items-center gap-2 rounded-[12px] px-2 -mx-2">
          {content}
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={api.toggle}
        aria-expanded={api.open}
        aria-controls={`agent-args-${item.id}-params`}
        className="agent-tool-row flex min-h-11 w-full cursor-pointer touch-manipulation items-center gap-2 rounded-[12px] px-2 -mx-2 text-left transition-colors hover:bg-white/55 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-ios-blue/30 [-webkit-tap-highlight-color:transparent]"
      >
        {content}
      </button>
    );
  };

  return (
    <div className="agent-rise flex flex-col gap-1">
      {/* D-19 分层参数 + D-23 窄屏底部抽屉。展开与布局切换都归 AgentParamDisclosure，
          这一行只负责说「这次调了什么工具、跑到哪一步」；参数与花费都在抽屉里，
          整行触发：点行展开。 */}
      {item.argsSummary !== undefined ? (
        <AgentParamDisclosure
          argsSummary={item.argsSummary}
          idPrefix={`agent-args-${item.id}`}
          toolName={item.tool}
          costCoins={item.costCoins}
          trigger={(api) => renderRow(api)}
        />
      ) : (
        renderRow({ open: false })
      )}

      {/* 逐镜/逐项进度：真实分母才画条，细 3px 灰轨 + 蓝色填充（与预览同款，
          reduced-motion 由 globals.css 兜住）。role=progressbar 带真实
          valuenow/valuemax，不虚报。计数只在这里说，行尾状态词只说「运行中…」。 */}
      {progress && (
        <div className="ml-[22px] flex flex-col gap-1">
          {/* 进度标签是闸道文字（可能是模型名／长英文串）：无换行策略时
              一个长 token 就把这一区撑出面板宽度（2026-09-20 根因清剿）。 */}
          <p className="break-words text-ios-caption1 leading-[1.4] text-muted-foreground [overflow-wrap:anywhere]">
            {progress.label ?? "处理中"} · 已完成 {progress.done}/{progress.total}
          </p>
          <div
            className="h-[3px] w-full overflow-hidden rounded-full bg-black/[0.06]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
            aria-label={`${progress.label ?? "处理中"} ${progress.done}/${progress.total}`}
          >
            <div
              className="lg-transition h-full rounded-full bg-ios-blue"
              style={{ width: pct + "%" }}
            />
          </div>
        </div>
      )}

      {/* 失败时的人类可读错误（R10-1）：gateway 的 tool.result error.human_message，
          让「红卡刷屏」不再是无声死循环——用户看得到它在修正什么。 */}
      {/* 失败原因两态（2026-10-11）：gateway 已分类的 code（如 flowmusic_*）渲染成
          分类状态位（一句话类别 + 是否可重试），不把可能夹带上游原文的 human_message
          直甩界面；未分类的过 sanitizeDisplayError 降级脱敏原文（兜底不消失、不裸 code）。 */}
      {taskStatusTone(item.status).isFailure &&
        (errorStatus ? (
          <div className="ml-[22px] flex flex-col gap-0.5 rounded-xl bg-destructive/10 px-2.5 py-1.5 text-ios-caption1 leading-relaxed text-destructive">
            <p className="font-medium">
              {errorStatus.label}
              <span className="ml-1 font-normal text-destructive/80">
                · {errorStatus.retryable ? "可重试" : "需人工处理"}
              </span>
            </p>
            <p className="break-words [overflow-wrap:anywhere]">{errorStatus.hint}</p>
          </div>
        ) : (
          item.error && (
            <p className="ml-[22px] break-words rounded-xl bg-destructive/10 px-2.5 py-1.5 text-ios-caption1 leading-relaxed text-destructive [overflow-wrap:anywhere]">
              {sanitizeDisplayError(item.error)}
            </p>
          )
        ))}

      {/* 需要授权（缺陷 C）：把 needs_authorization 渲染成 action 态，列出三选一供点击。
          三件事必须同时成立：① 语义说「需要授权」而非「完成」；② 明说尚未读到文件；
          ③ 三个 scope 选项可点，点击带 scope＋root 走授权。 */}
      {item.status === "needs_auth" && (
        <div className="ml-[22px] flex flex-col gap-2 rounded-[12px] bg-ios-blue/[0.06] p-2.5">
          <div className="flex items-start gap-2">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ios-blue" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-ios-footnote font-medium text-foreground/75">需要授权才能读取本机文件</p>
              {item.authorization?.root && (
                <p className="mt-0.5 break-words text-ios-caption1 text-foreground/55 [overflow-wrap:anywhere]">
                  路径：{item.authorization.root}
                </p>
              )}
              {item.authorization?.reason && (
                <p className="mt-0.5 break-words text-ios-caption1 text-foreground/55 [overflow-wrap:anywhere]">
                  {item.authorization.reason}
                </p>
              )}
              <p className="mt-0.5 text-ios-caption1 text-foreground/45">尚未读取任何文件；选择授权范围后才会读取。</p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            {(options.length > 0 ? options : (["once", "session", "permanent"] as AgentToolAuthScope[])).map((scope) => (
              <button
                key={scope}
                type="button"
                disabled={onAuthorize === undefined || authBusy !== null}
                onClick={() => {
                  if (onAuthorize === undefined || authBusy !== null) return;
                  setAuthBusy(scope);
                  Promise.resolve(onAuthorize(scope, item.authorization?.root)).catch(() => {
                    setAuthBusy(null);
                  });
                }}
                className={cn(
                  "flex min-h-9 w-full items-center justify-center gap-1.5 rounded-full border border-ios-blue/30 bg-white/60 px-3 text-ios-footnote font-medium text-ios-blue transition-colors",
                  "hover:bg-ios-blue/[0.10] active:scale-[0.99]",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-ios-blue/30",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  "touch-manipulation [-webkit-tap-highlight-color:transparent]",
                )}
              >
                {authBusy === scope && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {AUTH_SCOPE_LABELS[scope]}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 二进位读取（缺陷 D）：绝不把乱码当成功内容呈现——明说是二进制、指向下载路径。
          truncated 依「实际读到 bytes vs 文件 size」对比，不虚报未截断。 */}
      {item.binary && (
        <div className="ml-[22px] flex flex-col gap-1 rounded-[12px] bg-amber-500/[0.10] p-2.5">
          <div className="flex items-start gap-2">
            <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-ios-footnote font-medium text-foreground/80">这是本机媒体，文字通道不传字节</p>
              <p className="mt-0.5 break-words text-ios-caption1 text-foreground/55 [overflow-wrap:anywhere]">
                本机 agent 用 probe_media 看片，用 render_media 在这台电脑上剪完写回。不要当成已经读完。
              </p>
              {(item.readBytes !== undefined || item.totalBytes !== undefined) && (
                <p className="mt-0.5 text-ios-caption1 tabular-nums text-foreground/45">
                  已读 {item.readBytes ?? "?"} / 文件 {item.totalBytes ?? "?"} 字节
                  {item.truncated === true ? "（已截断）" : item.truncated === false ? "" : ""}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const AgentToolCard = memo(AgentToolCardComponent);
