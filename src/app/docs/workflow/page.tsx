import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { Film, Layers, Scissors, Sparkles, Workflow } from "lucide-react";
import { DocScreenshot, InlineCode, KeyCard, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "工作流：模板库与画布 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/workflow` },
  openGraph: {
    title: "工作流：模板库与画布 | 文档中心",
    description: "工作流：模板库与画布 | 文档中心",
    url: "/docs/workflow",
  },
};

// ---- 模板转盘卡面（与首页模板轮盘 8 张卡面一致，domain/name/note 逐字对齐）----

const TEMPLATE_GALLERY: Array<{ domain: string; name: string; note: string }> = [
  {
    domain: "小说",
    name: "小说影视化",
    note: "小说到成片全链：拆剧本→角色圣经→美术圣经→锁构图分镜→关键帧，工业流水线跑法",
  },
  {
    domain: "小说",
    name: "IP视觉包",
    note: "网文 IP 全案视觉：世界观锚定→主角色卡→名场面组图→封面主视觉一条链出齐",
  },
  {
    domain: "电商",
    name: "新品上市包",
    note: "新品素材流水线：产品锁→场景图→模特图→主视觉→多画幅批量，一次锁定全线一致",
  },
  {
    domain: "电商",
    name: "模特种草线",
    note: "平铺图到种草图流水线：服装提取→虚拟试穿→一致性网格→详情页排版",
  },
  {
    domain: "短剧",
    name: "剧本视觉化",
    note: "剧本到视觉资产工业链：拆场→分镜→主演角色卡→CP剧照→竖屏海报，门禁层层放行",
  },
  {
    domain: "短剧",
    name: "投放海报线",
    note: "短剧投放物料流水线：剧设锚定→主演海报→CP对戏图→信息流切片封面批量",
  },
  {
    domain: "艺术",
    name: "策展式创作",
    note: "主题到个展全链：情绪板→风格锚→成组作品→展陈主视觉，一致性当一等公民",
  },
  {
    domain: "艺术",
    name: "风格深研线",
    note: "艺术家风格深度内化流水线：解构→临摹对拍→变体矩阵→原创成组",
  },
];

const RECIPE_CHIPS: string[] = [
  "3D手办",
  "黏土手作",
  "Q版可爱",
  "胶片质感",
  "水墨插画",
  "水彩插画",
  "赛博朋克",
  "极简主义",
  "电影感",
  "日系动漫",
];

const LOD_LEVELS: Array<{ level: string; name: string; detail: string }> = [
  {
    level: "LOD 0",
    name: "画布总览",
    detail: "缩到最远（k < 0.18），每个历史画布变成一张可点击切换的方格卡片，实现跨画布鸟瞰切换。",
  },
  {
    level: "LOD 1",
    name: "导演鸟瞰",
    detail: "缩小视口（k < 0.37），只展示「剧本 / 资产 / 分镜 / 成品」等阶段色块与待确认进度，节点与连线自动收束。",
  },
  {
    level: "LOD 2",
    name: "制片协作（默认）",
    detail: "常规工作视口，完整挂载节点卡、连线、悬浮工具栏、状态徽章与实时生成进度。",
  },
  {
    level: "LOD 3",
    name: "工程透析",
    detail: "放大节点（k > 1.15）或双击媒体节点打开「工程透析」面板，查看真实请求体、参数指纹、耗时与时间线。",
  },
];

export default function DocsWorkflowPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 模板转盘与画布核心 ================= */}
      <section id="workflow" className="scroll-mt-28">
        <SectionTitle icon={Workflow}>工作流：模板库与画布</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          一句话太小，它自己拆；工程太大，别自己拆——模板库里有现成的流水线，画布是可随时接手改写的工作台。
        </p>

        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="模板转盘：4 个领域 8 条成熟产线"
              note={
                <>
                  首轮对话前，右侧是一台 3D 卡片转盘，4 个领域 8 条产线都摆在那。每张卡默认全部环节都会执行，直接按卡面上的「开始创作」即可；想挑着跑就点「调整环节」，点掉不需要的环节（实心 = 执行，描边 = 跳过），也可以
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">按住一路拖过去批量开/关</strong>
                  ，「开始创作」旁会显示 k/N。选定后右侧画布立刻铺出工序骨架，助理照单施工。
                </>
              }
            />
            <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 sm:px-7 sm:pb-7">
              {TEMPLATE_GALLERY.map((template) => (
                <div key={template.name} className="rounded-ios-2xl bg-[rgba(0,122,255,0.06)] p-4">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex shrink-0 items-center rounded-full bg-ios-blue px-2.5 py-0.5 text-ios-caption1 font-semibold text-white">
                      {template.domain}
                    </span>
                    <p className="text-ios-footnote font-semibold text-[rgba(0,0,0,0.85)]">{template.name}</p>
                  </div>
                  <p className="mt-1.5 text-ios-caption1 leading-relaxed text-[rgba(0,0,0,0.52)]">{template.note}</p>
                </div>
              ))}
            </div>

            <Step
              n="2"
              title="画布是工作台，不是画廊"
              note={
                <>
                  每张节点卡悬浮就有一排动作：<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「编辑提示词」「重新生成」</strong>
                  （只重跑这一个环节，不整链重来）、<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「连线到其他节点」</strong>、
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「高清放大」「设为主图」「编辑图片」「存入素材库」「下载」</strong>
                  ；右键另有<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「存为卡并锁定」</strong>、
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「转为参考图节点」「对齐与排列」「下载全部子图 (zip)」</strong>
                  。手势：拖空白平移、Shift/Ctrl+拖框选、Delete 删除、拖节点边缘圆点连线，图片文件直接拖进画布即上传。
                </>
              }
            />
            <div className="px-5 pb-6 sm:px-7 sm:pb-7">
              <DocScreenshot
                src="/docs/screenshots/canvas-dag.webp"
                alt="画布多泳道生产图"
                caption="意图拆解后在画布长出的多泳道生产图、询问卡与右侧缩略图导航"
              />
            </div>

            <Step
              n="3"
              title="续写靠嘴，不靠学按钮"
              note={
                <>
                  成品落进历史与画布之后，接着打一句「再来一组」「微调一下」就行；重型多环节需求，把
                  <a
                    href="/docs/assistant"
                    className="font-semibold text-ios-blue lg-transition hover:underline"
                  >
                    思考级别
                  </a>
                  选到
                  <a
                    href="/docs/assistant#beast-mode"
                    className="font-semibold text-ios-blue lg-transition hover:underline"
                  >
                    「极限」档
                  </a>
                  ，它会自动套成熟模板的工序结构当导演派活（详见
                  <a
                    href="/docs/assistant#beast-mode"
                    className="font-semibold text-ios-blue lg-transition hover:underline"
                  >
                    野兽模式
                  </a>
                  ）。
                </>
              }
            />

            <Step
              n="4"
              title="配方模板：现成的风格起点"
              note={
                <>
                  画布右键 →「提示词库 / 素材」→「配方模板」分页，10 个内建风格一键起稿：{" "}
                  {RECIPE_CHIPS.map((chip) => (
                    <span
                      key={chip}
                      className="mr-1.5 mt-1.5 inline-block rounded-full bg-[rgba(0,122,255,0.08)] px-2.5 py-0.5 text-ios-caption1 font-semibold text-ios-blue"
                    >
                      {chip}
                    </span>
                  ))}
                  <span className="mt-2 block">
                    官方口径：
                    <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「点击即把六槽配方摊开进表单，可改可撤销，不会直接生成。」</strong>
                  </span>
                </>
              }
            />
          </div>
        </div>
      </section>

      {/* ================= 画布顶栏与四段语义缩放 ================= */}
      <section id="lod" className="scroll-mt-28">
        <SectionTitle icon={Layers}>画布顶栏与四段语义缩放（LOD）</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          画布顶栏常驻常用工程入口：
          <InlineCode>收合 / 展开</InlineCode>、<InlineCode>新建画布</InlineCode>、<InlineCode>历史画布</InlineCode>、
          <InlineCode>资源库</InlineCode>、<InlineCode>LoRA</InlineCode>、<InlineCode>角色卡</InlineCode>、
          <InlineCode>项目资产</InlineCode>、<InlineCode>作品</InlineCode>，展开全屏后额外出现{" "}
          <InlineCode>节点清单</InlineCode>（点击任意节点可 450ms 平滑飞行居中）。右侧配有实时缩略图导航与四段缩放控制，左下角与缩放条内嵌带待确认计数的<strong className="font-semibold text-[rgba(0,0,0,0.75)]">「审查」</strong>入口。
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {LOD_LEVELS.map((item) => (
            <div key={item.level} className="lg-card rounded-ios-3xl p-5">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[rgba(0,122,255,0.1)] px-2.5 py-0.5 font-mono text-ios-caption1 font-semibold text-ios-blue">
                  {item.level}
                </span>
                <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">{item.name}</p>
              </div>
              <p className="mt-2 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ================= 5 类实体卡与 @ 精准引用 ================= */}
      <section id="entity-cards" className="scroll-mt-28">
        <SectionTitle icon={Sparkles}>5 类实体卡与 @ 精准引用</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="五种锁定卡：角色、场景、风格、道具、音频"
              note={
                <>
                  右键参考图节点选「存为卡并锁定」，可按<strong className="font-semibold text-[rgba(0,0,0,0.72)]">角色卡、场景卡、风格卡、道具卡、音频卡</strong>五类入库。锁定后，本画布所有后续生成自动携带对应提示词前缀、参考图与负面词。
                </>
              }
            />
            <Step
              n="2"
              title="角色变体卡与血统溯源"
              note={
                <>
                  画布上已有角色卡时，右键新造型参考图可直接选<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「存为角色变体卡」</strong>并挂靠到母卡（换装、战损、不同年龄段）；顶栏「角色卡」抽屉内每张卡都带<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「溯源」</strong>入口，可查看从哪张节点图与历史任务衍生而来。
                </>
              }
            />
            <Step
              n="3"
              title="@[角色:名称] 与 @图片N 实时解析"
              note={
                <>
                  在节点提示词编辑器中输入 <InlineCode>@[角色:名称]</InlineCode> 或 <InlineCode>@图片N</InlineCode>，编辑器下方的「本镜参考素材」面板（<InlineCode>ShotReferencePanel</InlineCode>）会按<strong className="font-semibold text-[rgba(0,0,0,0.72)]">行内 @ 引用 &gt; 本镜指定 &gt; 项目锁定</strong>优先级实时展开实际送入生成的素材，并把漏引的锁定卡或拼写未命中的 token 高亮标出。
                </>
              }
            />
          </div>
          <div className="px-5 pb-6 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/lock-card.webp"
              alt="存为卡并锁定弹窗"
              caption="右键参考图节点「存为卡并锁定」：支持角色卡 / 场景卡 / 风格卡 / 道具卡 / 音频卡"
              maxWidthClass="max-w-lg"
            />
          </div>
        </div>
      </section>

      {/* ================= 分镜表、门禁检查与配音回写 ================= */}
      <section id="storyboard" className="scroll-mt-28">
        <SectionTitle icon={Film}>21 栏分镜表与 7 步剧集流程</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="21 栏结构化分镜与 7 步剧集面板"
              note={
                <>
                  长片与短剧画布的分镜节点采用 21 栏结构化契约（景别、拍摄角度、运镜、表演动作、台词、旁白、出场角色/场景/道具卡、视觉提示词等分组呈现）。点顶栏<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「作品」</strong>可展开 7 步剧集创作面板，按分集实时统计当前阶段。
                </>
              }
            />
            <Step
              n="2"
              title="确定性分镜门禁检查与旧稿标旧"
              note={
                <>
                  生成关键帧前可在「作品」或「审查」面板运行确定性分镜门禁检查，逐条列出通过项、未通过项与缺失栏位（不虚报模糊百分比）。当上游剧本、台词或分镜描述发生改动时，对应的下游旧稿会被自动标记为<strong className="font-semibold text-[rgba(0,0,0,0.72)]">旧稿</strong>，提醒重跑或复核。
                </>
              }
            />
            <Step
              n="3"
              title="按 shotIndex 配音回写与签名 sig 复用"
              note={
                <>
                  在剧集面板点击「补齐配音（先试算费用）」，系统先干跑报价（显示台词行数、总字数与预计花费），确认后再真跑。每条语音按镜头身份 <InlineCode>shotIndex</InlineCode> 回写对应分镜节点，并附带内容签名 <InlineCode>sig</InlineCode>：台词与音色未改的镜头在续跑时自动沿用旧音轨，不重复扣费。
                </>
              }
            />
          </div>
          <div className="px-5 pb-6 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/film-strip.webp"
              alt="连续分镜与关键帧一致性展示"
              caption="连续分镜节点与角色/场景锁定后的关键帧一致性展示"
            />
          </div>
        </div>
      </section>

      {/* ================= 图片编辑、视频抽帧与多版位 ================= */}
      <section id="editing-and-av" className="scroll-mt-28">
        <SectionTitle icon={Scissors}>图片编辑、视频抽帧与影音工具链</SectionTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <KeyCard icon={Scissors} title="图片编辑 5 种模式与一稿多版位">
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">5 种编辑模式：</strong>
                裁剪、切图、抠除、旋转，以及第 5 种<strong className="font-semibold text-[rgba(0,0,0,0.78)]">「角度」</strong>（前端三维示意图确认后由 AI 按新视角重绘，产物作为子节点连线插回，原图永远保留）。
              </li>
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">一稿多版位：</strong>
                图片节点右键选「一稿多版位（按常用尺寸裁切）」，自动按 13 种主流广告版位（1:1、3:2、2:3、16:9、9:16、4:5、21:9 等）智能裁剪出图。
              </li>
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">恢复上一版：</strong>
                每次生成或编辑都会自动落版（单节点保留上限 20 版、单项目总上限 400 版），节点右键随时一键回退。
              </li>
            </ul>
          </KeyCard>

          <KeyCard icon={Film} title="视频抽帧、续拍与 23 种运镜">
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">截帧与序列帧：</strong>
                视频节点左上角提供「截帧」（提取当前播放时刻画面）与「序列帧」（等距抽取多帧落成图片节点，单次上限 600 秒 / 600 帧）。
              </li>
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">视频生成与再创作：</strong>
                支持 Seedance 2.5 视频生成、<InlineCode>extend_video</InlineCode> 续拍延长、以及 <InlineCode>edit_video</InlineCode> 局部重画；内置 23 种互斥摄影机运镜预设（推轨、希区柯克变焦、半环绕、稳定器跟拍、甩镜等）。
              </li>
              <li>
                <strong className="font-semibold text-[rgba(0,0,0,0.78)]">配乐、TTS 与成片字幕：</strong>
                支持多引擎 AI 配乐与 8 个实测可播的中文 TTS 音色（含主路 CosyVoice2 与降级语音库），成片合成自动按 7–12 字自然断句烧录字幕并与音频节拍对齐卡点。
              </li>
            </ul>
          </KeyCard>
        </div>
      </section>
    </div>
  );
}
