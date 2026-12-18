import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { Brain, Ghost, Settings2, Zap } from "lucide-react";
import { DocScreenshot, InlineCode, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "助理设定与野兽模式 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/assistant` },
  openGraph: {
    title: "助理设定与野兽模式 | 文档中心",
    description: "助理设定与野兽模式 | 文档中心",
    url: "/docs/assistant",
  },
};

// ---- 教学文案数据（与助理设定弹层 / 输入区思考级别菜单同文案）----

const GEAR_SETTING_ITEMS: Array<{ name: string; desc: string; tags?: Array<{ k: string; v: string }> }> = [
  {
    name: "我的技能",
    desc: "把你自己的做法存成私有技能（列举、新增、编辑、删除），在输入框打「/」即可在私有技能分区中直接调用。",
  },
  {
    name: "我的记忆",
    desc: "打开「我的记忆」管理面板，随时查看、新增、编辑或彻底删除助理记住的内容，控制记忆总开关与历史索引。",
  },
  {
    name: "隐藏思维链",
    desc: "开启后界面只显示最终回答与任务进度，折叠或隐藏流式与历史推理文本，保留原数据不变。",
  },
  {
    name: "互动模式",
    desc: "三档滑杆，决定干活路上助理多久停下来问你一次。",
    tags: [
      { k: "协作", v: "剧本、资产、分镜三步停下等你确认，确认后自动续跑，其余环节自动" },
      { k: "预设", v: "一次整包授权，一路跑完，只有扣费与关键决策拦你" },
      { k: "自动", v: "一键发送直出结果，连扣费确认都自动放行，全程不问你" },
    ],
  },
];

const THINKING_LEVELS: Array<{ k: string; v: string }> = [
  { k: "低", v: "更快、更省，适合简单出图与轻量修改" },
  { k: "中（默认）", v: "速度与质量兼顾，日常创作的默认档位" },
  { k: "高", v: "先充分思考再动手，拆解与工具协同更全面" },
  { k: "极限", v: "最高质量、开启野兽模式，多专家子助理并行调度（见下）" },
];

export default function DocsAssistantPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 助理设定与思考级别 ================= */}
      <section id="settings" className="scroll-mt-28">
        <SectionTitle icon={Settings2}>助理设定与思考级别</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          设定分两处：右上角齿轮「设置」里共有 4 项（我的技能、我的记忆、隐藏思维链、互动模式）；输入区底部工具行、「+」按钮右侧是「思考级别」，桌面端紧邻「本机文件权限」开关。
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="lg-card flex flex-col rounded-ios-3xl p-5">
            <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">右上角齿轮「设置」（4 项）</p>
            <p className="mt-1 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
              管技能、管记忆、调显示与授权节奏。
            </p>
            <ul className="mt-3 space-y-3">
              {GEAR_SETTING_ITEMS.map((item) => (
                <li key={item.name} className="rounded-ios-2xl bg-[rgba(0,0,0,0.03)] p-3 text-ios-footnote leading-relaxed">
                  <p className="font-semibold text-[rgba(0,0,0,0.82)]">{item.name}</p>
                  <p className="mt-1 text-[rgba(0,0,0,0.58)]">{item.desc}</p>
                  {item.tags ? (
                    <ul className="mt-2 space-y-1.5">
                      {item.tags.map((t) => (
                        <li key={t.k} className="text-ios-caption1 leading-relaxed">
                          <span className="mr-2 inline-flex items-center rounded-full bg-[rgba(0,122,255,0.08)] px-2 py-0.5 font-semibold text-ios-blue">
                            {t.k}
                          </span>
                          <span className="text-[rgba(0,0,0,0.58)]">{t.v}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          <div className="lg-card flex flex-col rounded-ios-3xl p-5">
            <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">底部工具行：思考级别</p>
            <p className="mt-1 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
              位于输入区底部工具行、<InlineCode>+</InlineCode> 按钮右侧；在桌面端紧邻「本机文件权限」开关，决定一句话要多想、多省以及是否开启野兽模式。
            </p>
            <ul className="mt-3 space-y-2.5">
              {THINKING_LEVELS.map((option) => (
                <li key={option.k} className="text-ios-footnote leading-relaxed">
                  <span className="mr-2 inline-flex items-center rounded-full bg-[rgba(0,122,255,0.08)] px-2.5 py-0.5 font-semibold text-ios-blue">
                    {option.k}
                  </span>
                  <span className="text-[rgba(0,0,0,0.58)]">{option.v}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 rounded-ios-2xl bg-[rgba(0,122,255,0.06)] p-3.5 text-ios-caption1 leading-relaxed text-[rgba(0,0,0,0.58)]">
              桌面端使用 Eimu 桌面壳时，紧邻思考级别右侧会出现「本机文件权限」开关，支持四档本机目录读写授权，详见{" "}
              <a href="/docs/director#desktop" className="font-semibold text-ios-blue lg-transition hover:underline">
                3D 导演台与桌面联动
              </a>
              。
            </p>
          </div>
        </div>
      </section>

      {/* ================= 临时对话与回合中引导（Steer） ================= */}
      <section id="temporary-steer" className="scroll-mt-28">
        <SectionTitle icon={Ghost}>临时对话与回合中引导（Steer）</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="临时对话 · 不记忆"
              note={
                <>
                  点击对话头部右上角的幽灵按钮，即可切换为<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「临时对话 · 不记忆」</strong>。临时会话在服务端强制不读取已有长期记忆与跨会话历史，也不把本轮内容写入长期记忆或历史搜索索引；再点一次可取消。
                </>
              }
            />
            <Step
              n="2"
              title="回合中引导（Steer）：不打断直接纠偏"
              note={
                <>
                  当助理正在执行多步生成或长任务时，不需要点击停止重来。直接在输入框打字并发送，发送动作会自动变为<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「引导本轮」</strong>，将你的补充要求直接插进当前执行回合，在不中断现有步骤的前提下实时调整后续方向。
                </>
              }
            />
          </div>
        </div>
      </section>

      {/* ================= 我的记忆与跨会话召回 ================= */}
      <section id="memory" className="scroll-mt-28">
        <SectionTitle icon={Brain}>我的记忆与跨会话召回</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          助理记住的偏好、品牌设定与常用约束完全透明且由你掌控，入口位于右上角齿轮「设置 → 我的记忆 → 管理」。
        </p>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="双开关独立控制：使用与记录分离"
              note={
                <>
                  面板顶部提供两个独立开关：<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「使用记忆」</strong>控制助理是否参考长期记忆与历史对话（关闭后完全隔离）；<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「自动记录新记忆」</strong>控制是否从新对话中自动提炼偏好（关闭后保留已有条目，不再新增）。
                </>
              }
            />
            <Step
              n="2"
              title="手动增改删、导出与 200 条容量"
              note={
                <>
                  你可以随时手动添加长期设定（例如品牌色、常用画幅、固定音色），对已有条目的标题与正文就地编辑、按关键词搜索过滤，或点击导出为{" "}
                  <InlineCode>eimu-memories.json</InlineCode>。私有记忆上限为 <strong className="font-semibold text-[rgba(0,0,0,0.75)]">200 条</strong>，密码或密钥类敏感信息会被自动拦截，不会落盘。
                </>
              }
            />
            <Step
              n="3"
              title="对话历史检索：跨会话召回「上次那个方案」"
              note={
                <>
                  开启「使用记忆」时，底层通过 <strong className="font-semibold text-[rgba(0,0,0,0.75)]">FTS5 + CJK 双字索引</strong>自动检索过往会话。你在新会话里说「用上次那个方案」「按前几天那套暗色调」，助理可直接召回对应上下文；面板内也可一键清空历史检索索引（只清索引，不删原对话）。
                </>
              }
            />
            <Step
              n="4"
              title="硬删除防复活：说忘掉就真抹掉"
              note={
                <>
                  无论在对话中直接对助理说<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「忘掉这件事」</strong>，还是在「我的记忆」面板点删除，都会执行服务端硬删除——正文、历史世代、目录与检索索引一并抹除，并写入指纹墓碑防止历史回填时重新复活，删除后立即生效。
                </>
              }
            />
          </div>
          <div className="px-5 pb-6 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/memory-modal.webp"
              alt="我的记忆管理面板截图"
              caption="「我的记忆」管理面板：使用记忆与自动记录开关、手动添加、编辑删除及导出 JSON"
              maxWidthClass="max-w-lg"
            />
          </div>
        </div>
      </section>

      {/* ================= 野兽模式（独立醒目卡） ================= */}
      <section id="beast-mode" className="scroll-mt-28">
        <div className="lg-card relative overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="bg-[rgba(175,82,222,0.03)] p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <Zap className="h-4 w-4 text-[#9B3FBF]" />
              <h2 className="text-ios-title3 font-semibold text-[rgba(0,0,0,0.85)]">野兽模式</h2>
              <span className="rounded-full bg-[rgba(0,0,0,0.05)] px-2.5 py-0.5 text-ios-caption1 font-semibold text-[rgba(0,0,0,0.62)]">
                思考级别选到「极限」时开启
              </span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <p className="rounded-ios-2xl bg-[rgba(0,0,0,0.04)] p-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
                <span className="mb-1 block text-ios-caption1 font-semibold text-[rgba(0,0,0,0.44)]">常规档（低/中/高）的它，只是轻声建议：</span>
                「大部分场合不需要开启，留给真正硬核的点子」
              </p>
              <p className="rounded-ios-2xl bg-[rgba(175,82,222,0.08)] p-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.66)]">
                <span className="mb-1 block text-ios-caption1 font-semibold text-[#9B3FBF]">选到极限档以后：</span>
                「模型使用所有工具协助，拼尽全力达到最完美的效果，满足追求极限的你」
              </p>
            </div>
            <p className="mt-5 text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">它到底干了什么</p>
            <ol className="mt-2.5 space-y-2.5">
              <li className="rounded-ios-2xl bg-[rgba(0,0,0,0.04)] p-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
                <span className="mr-1.5 font-semibold text-[rgba(0,0,0,0.72)]">常规档（低/中/高）：</span>
                一位全能工匠独立干活——选模型、写提示词、生成、交付都它自己来，快、便宜，适合一张图、一段视频、微调。
              </li>
              <li className="rounded-ios-2xl bg-[rgba(175,82,222,0.06)] p-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.66)]">
                <span className="mr-1.5 font-semibold text-[#9B3FBF]">极限档：</span>
                助理放下工具改当<strong className="font-semibold text-[rgba(0,0,0,0.78)]">导演</strong>——先把愿望拆成工序并写成任务书，派给编剧、视觉、音乐、剪辑、3D 等
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">专家子助理</strong>
                并行施工，回收每件产出逐件验收，不达标返工；右侧画布从聊天气泡长成一条
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">生产泳道</strong>
                （计划卡→工具卡→成品，每环可点开看）。
              </li>
              <li className="rounded-ios-2xl bg-[rgba(0,0,0,0.04)] p-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
                <span className="mr-1.5 font-semibold text-[rgba(0,0,0,0.72)]">自动配流水线：</span>
                硬核需求（电商上新、短片短剧、长片、角色设定这类大工程）会自动套上成熟生产模板的工序结构，不用你懂分镜术语。
              </li>
            </ol>
            <p className="mt-4 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
              <strong className="font-semibold text-[rgba(0,0,0,0.72)]">
                代价是更慢、更贵，产出是「一整套」而不是「一张图」
              </strong>
              。
            </p>
            <p className="mt-3 rounded-ios-2xl bg-[rgba(255,149,0,0.1)] p-3.5 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.66)]">
              <strong className="font-semibold text-[#C76A00]">建议：</strong>
              先在思考级别里选到「极限」，用示例句「把我这篇小说改成成片，先给我分镜表」或「做一个漫威级别的战斗影片，大概15秒」试一次，观察它拆解任务与协同交付的全过程。
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <DocScreenshot
                src="/docs/screenshots/beast-mode-dispatch.webp"
                alt="极限模式拆解任务与子助理派工实景"
                caption="极限模式拆解任务、派出专家子助理与独立评审实景"
              />
              <DocScreenshot
                src="/docs/screenshots/dam-mech-poster.webp"
                alt="极限模式对应的成片画面"
                caption="多泳道协同交付的对应成片画面"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
