import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import {
  BookOpen,
  Box,
  Brain,
  CheckCircle2,
  Compass,
  CreditCard,
  Film,
  History,
  Layers,
  Plug,
  Repeat,
  Rocket,
  Settings2,
  Share2,
  Sparkles,
  UserCheck,
  Wand2,
  Workflow,
} from "lucide-react";
import { Callout, DocScreenshot, InlineCode, SectionTitle, Specular, Step } from "./DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "AI 助理快速上手 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs` },
  openGraph: {
    title: "AI 助理快速上手 | 文档中心",
    description:
      "从一句话开始创作：了解 Eimu AI 助理的对话入口、思考级别、野兽模式专家协作、81 节点画布、3D 导演台、作品审阅与分享。",
    url: "/docs",
  },
};

// ---- 教学文案数据（现场逐字：与助理聊天首页示例句同文案）----

const EXAMPLE_PROMPTS: Array<{ text: string; note: string }> = [
  { text: "画一只戴帽子的橘猫，水彩风格", note: "一句话生图，最常见的起点" },
  { text: "让这瓶香水出现在落日海滩，自然光", note: "给参考图，再给感觉" },
  // 2026-09-28（P0-1 剧本入口曝光）：与首页聊天空态第三颗 chip 同文案（本档约定
  // 逐字同步），换成剧本/长文改编口径——这一句会把助理带进「剧本→分镜→成片」
  // 那条重型产线，正是「这里可以丢剧本」的示范。
  { text: "把我这篇小说改成成片，先给我分镜表", note: "丢一段长文进来：自动拆剧本→分镜→成片的重型产线" },
];

// ---- 全平台核心能力矩阵 ----

const CAPABILITY_CARDS: Array<{
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    title: "一句话到 81 节点工业产线",
    desc: "从单张生图到长篇剧本拆解、分镜设计、配音配乐与剪辑合成，助理自动编排整条工作流。",
    icon: Workflow,
  },
  {
    title: "50+ 模型与 23 种运镜 13 种版位",
    desc: "覆盖主流图像、视频、音乐与 3D 模型，内置 23 种电影运镜与 13 种社媒投放比例自动适配。",
    icon: Film,
  },
  {
    title: "21 栏分镜表与质量门禁",
    desc: "结构化 21 栏分镜规划镜头景别、构图与节奏，每环附独立评审门禁，不达标自动返工。",
    icon: CheckCircle2,
  },
  {
    title: "3D 导演台与 Blender / UE 联动",
    desc: "在导演台调度机位、灯光与角色朝向，并支持连接本地 Blender 与 Unreal Engine 桌面工作流。",
    icon: Box,
  },
  {
    title: "@[角色:xxx] 实体卡跨镜锁脸",
    desc: "把角色、场景与道具沉淀为实体卡，后续分镜只需 @ 引用即可保持外貌与服化道稳定一致。",
    icon: UserCheck,
  },
  {
    title: "我的记忆 v2 与临时对话",
    desc: "长期记住你的审美偏好、常用规格与工作习惯；需要一次性尝试或避开留痕时，右上角一键开启临时对话。",
    icon: Brain,
  },
  {
    title: "作品按镜审阅与公开分享做同款",
    desc: "成片支持按镜头对比不同版本、单镜重做或回退；公开分享页支持观众直接一键复刻同款工作流。",
    icon: Share2,
  },
  {
    title: "Remote MCP 与 OpenAI 兼容 API",
    desc: "通过 Remote MCP 把 Eimu 助理直接接入常见开发与创作客户端，或用标准 OpenAI 协议集成到自有系统。",
    icon: Plug,
  },
];

// ---- 真实交付截图展示 ----

const LANDSCAPE_SHOWCASE_SHOT: {
  src: string;
  alt: string;
  caption: string;
} = {
  src: "/docs/screenshots/dam-mech-poster.webp",
  alt: "15 秒机甲战斗成片交付实景与分镜节点画布截图",
  caption:
    "成片交付实景：从剧本分镜到 15 秒高燃机甲战斗成片，每镜资产与成片渲染节点在画布上逐一落地。",
};

const PORTRAIT_SHOWCASE_SHOTS: Array<{
  src: string;
  alt: string;
  caption: string;
}> = [
  {
    src: "/docs/screenshots/beast-mode-dispatch.webp",
    alt: "开启极限思考级别后，助理派出专家子助理协作、进行独立评审并给出整包报价的真实对话截图",
    caption:
      "极限思考级别与野兽模式：助理自动派出多专家席位分工执行、完成独立评审，并在开工前摊开透明整包报价。",
  },
  {
    src: "/docs/screenshots/prompt-expansion.webp",
    alt: "一句画一只戴帽子的橘猫自动扩写成六槽结构化提示词的界面截图",
    caption:
      "六槽结构化扩写：你只需说「画一只戴帽子的橘猫」，助理会自动补齐主体、场景、光线、构图、材质与风格六槽细节。",
  },
];

// ---- 分篇导航卡：每篇一句话导语，链往各子页 ----

const DOC_CARDS: Array<{
  href: string;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    href: "/docs/assistant",
    title: "助理设定与记忆",
    desc: "右上角齿轮、「+」旁的思考级别、野兽模式多专家席位协作，以及我的记忆 v2 与临时对话。",
    icon: Settings2,
  },
  {
    href: "/docs/workflow",
    title: "工作流与画布",
    desc: "模板转盘、画布手势、六槽配方与 @[角色:xxx] 实体卡跨镜锁脸，大工程一条链跑完。",
    icon: Workflow,
  },
  {
    href: "/docs/director",
    title: "3D 导演台与桌面端",
    desc: "三维机位调度、场景预览，以及桌面端 Blender 与 Unreal Engine 本地桥接联动。",
    icon: Box,
  },
  {
    href: "/docs/works",
    title: "作品审阅与分享",
    desc: "在资料库查看成片，按镜对比候选版本、导入剧本，并将作品公开分享给他人做同款。",
    icon: Layers,
  },
  {
    href: "/docs/history",
    title: "历史素材复用",
    desc: "生成过的每样东西都有账，再来 N 组、微调变体、整套参数载入，不用从头再来。",
    icon: History,
  },
  {
    href: "/docs/billing",
    title: "充值、计费与团队",
    desc: "充值步骤、四档方案、团队席位协作，以及预扣、结算、失败自动退回的一本账。",
    icon: CreditCard,
  },
  {
    href: "/docs/mcp",
    title: "把助理带走",
    desc: "Remote MCP 免克隆一键接入，以及面向进阶用户的本机自架 stdio 服务完整教程。",
    icon: Plug,
  },
  {
    href: "/docs/api",
    title: "开发进阶",
    desc: "OpenAI 兼容 B 端 API：异步提交与轮询、模型清单与端点目录随 OpenAPI 实时更新。",
    icon: Rocket,
  },
];

const RECIPE_CARDS: typeof DOC_CARDS = [
  {
    href: "/use-cases",
    title: "场景指南",
    desc: "17 个行业、各 6 个子场景，写清构图光线比例，提示词可直接复制。",
    icon: Sparkles,
  },
  {
    href: "/workflows",
    title: "创作产线",
    desc: "小说影视化、电商上新等 8 条多步产线，每一环做什么、交付什么。",
    icon: Workflow,
  },
  {
    href: "/skills",
    title: "技能目录",
    desc: "助理会的全部 133 条技能；在输入框打「/」也能直接调用。",
    icon: Repeat,
  },
];

export default function DocsPage() {
  return (
    <div className="flex flex-col gap-8">
      {/* ================= Hero ================= */}
      <section className="pt-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-ios-blue" />
          <p className="text-ios-footnote font-semibold text-ios-blue">教程与参考</p>
        </div>
        <h1 className="mt-2 text-ios-title1 font-bold tracking-tight text-[rgba(0,0,0,0.85)] sm:text-ios-largetitle">
          AI 助理快速上手
        </h1>
        <p className="mt-3 max-w-2xl text-ios-body leading-relaxed text-[rgba(0,0,0,0.58)]">
          不懂参数和节点也能立刻开工——说出一句愿望，助理负责研究、规划、调用工具与评审交付。
        </p>
      </section>

      {/* ================= 怎么开始对话 ================= */}
      <section id="start" className="scroll-mt-28">
        <SectionTitle icon={Wand2}>怎么开始对话</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="认识工作台四周的新入口"
              note={
                <>
                  打开首页就是 AI 助理：左侧对话、右侧模板与画布。助理头部左上角是
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「资料库」</strong>
                  （可在「对话 | 作品 | 资产」三段间一键切换）；右上角依次提供
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">
                    「临时对话」「直接生成」「设置」「项目」
                  </strong>
                  侧栏；输入区左下角 <InlineCode>+</InlineCode> 旁可切换
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「思考级别」</strong>
                  （低 / 中 / 高 / 极限），键入 <InlineCode>/</InlineCode> 可直接呼叫技能。
                </>
              }
            />
            <Step
              n="2"
              title="直接说出愿望，或点助理给出的示例"
              note={<>不确定说什么？照抄这三句试试，每句都是一类玩法：</>}
            />
            <div className="grid gap-3 px-5 pb-5 sm:grid-cols-3 sm:px-7 sm:pb-7">
              {EXAMPLE_PROMPTS.map((example) => (
                <div key={example.text} className="rounded-ios-2xl bg-[rgba(0,122,255,0.06)] p-4">
                  <p className="text-ios-footnote font-semibold text-ios-blue">“{example.text}”</p>
                  <p className="mt-1.5 text-ios-caption1 leading-relaxed text-[rgba(0,0,0,0.52)]">{example.note}</p>
                </div>
              ))}
            </div>
            <Step
              n="3"
              title="描述越像说话越好，需要深度协作就开高/极限思考"
              note={
                <>
                  给对象、给感觉、给用途，例如
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「磨砂黑保温杯，电商主图，干净背景」</strong>
                  。复杂剧本或长片直接把思考级别切到「高」或「极限」，助理会自动调度多专家席位分工完成。
                </>
              }
            />
          </div>
        </div>
      </section>

      {/* ================= 一轮对话里会发生什么 ================= */}
      <section id="flow" className="scroll-mt-28">
        <SectionTitle icon={Repeat}>一轮对话里会发生什么</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          发出第一句话后，这一轮里你会依次看到这些过程，每一步都透明可控：
        </p>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step n="1" title="你说一句，或传图/传剧本" note="一句人话、参考图、甚至整篇小说都可以，格式不限。" />
            <Step
              n="2"
              title="助理先回一张计划卡"
              note={
                <>
                  它打算拆成几步、调用哪些模型、预估花多少积分，都写在
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">计划卡</strong>
                  里；然后按你设定的互动模式请求授权或直接开工（见〈
                  <a href="/docs/assistant" className="font-semibold text-ios-blue lg-transition hover:underline">
                    助理设定与记忆
                  </a>
                  〉）。
                </>
              }
            />
            <Step
              n="3"
              title="过程全程可见：思考链、专家子助理与工具卡"
              note={
                <>
                  你会看到可折叠的<strong className="font-semibold text-[rgba(0,0,0,0.72)]">思考链</strong>
                  （偏好安静界面也可在右上角设置里开启「隐藏思维链」），以及逐个推进的工具卡与专家子助理任务（生图／视频／配音／3D 等从{" "}
                  <InlineCode>pending</InlineCode> 走到完成）。
                </>
              }
            />
            <Step
              n="4"
              title="执行中随时「引导本轮」（Steer）或停止"
              note={
                <>
                  助理正在干活时，发送键会变为<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「引导本轮」</strong>
                  ——发现方向偏了直接打字插话纠偏，不必中断重来；按停止键也可安全取消排队或中止当前步，未执行部分自动退回。
                </>
              }
            />
            <Step
              n="5"
              title="成品自动落到画布与资料库"
              note={
                <>
                  产出会出现在右侧<strong className="font-semibold text-[rgba(0,0,0,0.72)]">画布</strong>
                  和左上角「资料库」的「作品 / 资产」里：可逐镜审阅、对比版本、复刻参数，或直接公开分享给他人做同款。
                </>
              }
            />
          </div>
        </div>
      </section>

      {/* ================= 全平台核心能力全景 ================= */}
      <section id="capabilities" className="scroll-mt-28">
        <SectionTitle icon={Compass}>全平台核心能力全景</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          除了单轮生图，Eimu 背后是一整套从研究、分镜、3D 调度到多端交付的完整创作引擎：
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITY_CARDS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="lg-card flex flex-col rounded-ios-3xl p-5">
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 shrink-0 text-ios-blue" />
                  <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">{item.title}</p>
                </div>
                <p className="mt-2.5 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">{item.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex flex-col gap-5">
          <DocScreenshot
            src={LANDSCAPE_SHOWCASE_SHOT.src}
            alt={LANDSCAPE_SHOWCASE_SHOT.alt}
            caption={LANDSCAPE_SHOWCASE_SHOT.caption}
          />
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {PORTRAIT_SHOWCASE_SHOTS.map((shot) => (
              <DocScreenshot key={shot.src} src={shot.src} alt={shot.alt} caption={shot.caption} />
            ))}
          </div>
        </div>

        <div className="mt-4">
          <Callout tone="info" title="一句话提示">
            所有复杂模型路由、提示词扩写、实体锁脸与失败重跑均由助理在后台自动消化，你只需在对话里把注意力放在画面和故事本身。
          </Callout>
        </div>
      </section>

      {/* ================= 全部篇章 ================= */}
      <section>
        <SectionTitle icon={BookOpen}>全部篇章</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          其余内容已分成八篇，各讲各的，按需取用：
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {DOC_CARDS.map((doc) => {
            const Icon = doc.icon;
            return (
              <a
                key={doc.href}
                href={doc.href}
                className="lg-card flex flex-col rounded-ios-3xl p-5 lg-transition hover:bg-[rgba(0,122,255,0.06)]"
              >
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 shrink-0 text-ios-blue" />
                  <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">{doc.title}</p>
                </div>
                <p className="mt-2.5 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">{doc.desc}</p>
              </a>
            );
          })}
        </div>
      </section>

      {/* ================= 找现成做法 =================
          /use-cases、/workflows 在首页只以视觉隐藏的 SEO 块存在，/skills 只能在
          输入框打「/」时撞见——三处对用户是零入口，从文档中心给出可见路径。 */}
      <section>
        <SectionTitle icon={Wand2}>找现成做法</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          不想从零写提示词，就从这三处挑一个照着做：
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {RECIPE_CARDS.map((doc) => {
            const Icon = doc.icon;
            return (
              <a
                key={doc.href}
                href={doc.href}
                className="lg-card flex flex-col rounded-ios-3xl p-5 lg-transition hover:bg-[rgba(0,122,255,0.06)]"
              >
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 shrink-0 text-ios-blue" />
                  <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">{doc.title}</p>
                </div>
                <p className="mt-2.5 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">{doc.desc}</p>
              </a>
            );
          })}
        </div>
      </section>
    </div>
  );
}
