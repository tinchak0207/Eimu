import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { History } from "lucide-react";
import { DocScreenshot, InlineCode, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "历史素材复用 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/history` },
  openGraph: {
    title: "历史素材复用 | 文档中心",
    description: "历史素材复用 | 文档中心",
    url: "/docs/history",
  },
};

export default function DocsHistoryPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 历史素材复用 ================= */}
      <section id="history" className="scroll-mt-28">
        <SectionTitle icon={History}>历史素材复用</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          生成过的每样东西都有账——历史就是你的素材库，复用不用从头再来。
        </p>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="生成历史：找得到"
              note={
                <>
                  从助理面板左上角「资料库 → 作品」进入（页面顶部可在「作品 | 生成记录」之间切换，也可直接访问{" "}
                  <InlineCode>/history</InlineCode>）；支持按关键词搜索，按「图片」「视频」「音频」「工作流」类型筛选（音频卡可在列表内直接播放，工作流记录自带工序结构图缩图），也支持按项目筛选并查看项目资产总览。点开大图可看模型、时间、消耗金币；重跑衍生的记录带「衍生自任务」徽章，可溯源。
                </>
              }
            />
            <Step
              n="2"
              title="单卡复用、批量操作与公开分享"
              note={
                <>
                  每张卡悬浮可做「收藏」「下载」、
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「用这套参数继续做图」</strong>
                  （把这一单的配方整套载回工作站接着做）、
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「再来 N 组」「微调变体」</strong>、
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「交给 AI 助理继续做」</strong>
                  （把提示词与原参数带回助理对话续写）、「存为资产」「分享」「删除」。开启多选后会弹出批量工具条，支持批量下载 zip、批量收藏与批量删除；卡片与灯箱内的「分享」弹窗可生成不可枚举的{" "}
                  <InlineCode>/p/&lt;shareId&gt;</InlineCode> 公开链接，可选隐藏提示词并随时撤销。
                </>
              }
            />
            <Step
              n="3"
              title="两种复用姿势"
              note={
                <>
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「再来 N 组」</strong>＝按这条记录的原配方原样重跑，参数不改动；
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「微调变体」</strong>
                  ＝改提示词、模型或尺寸后，按新配方批量重跑。组数可选 1/2/3/5/8（默认 3），弹窗逐单显示「上次实付 X 币」与本次预估（「本次预估 N 张 × P 币 ≈ T 币」），按「提交 N 个任务」下单；原配方带参考图的会「由任务系统原样带上」。
                </>
              }
            />
          </div>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <DocScreenshot
            src="/docs/screenshots/history-grid.webp"
            alt="生成历史与资料库作品网格视图"
            caption="资料库「作品 | 生成记录」筛选、项目资产总览与单卡复用操作"
          />
          <DocScreenshot
            src="/docs/screenshots/rerun-modal.webp"
            alt="再来 N 组与微调变体弹窗"
            caption="「再来 N 组 / 微调变体」弹窗：显示上次实付、组数与预估金币"
            maxWidthClass="max-w-lg"
          />
        </div>
        <p className="mt-4 max-w-3xl rounded-ios-2xl bg-[rgba(255,149,0,0.1)] p-3.5 text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.66)]">
          <strong className="font-semibold text-[#C76A00]">提示：</strong>
          重跑前会预检余额，不足时提示「余额不足，请先充值再重跑」——充值见〈
          <a
            href="/docs/billing"
            className="font-semibold text-ios-blue lg-transition hover:underline"
          >
            充值与计费
          </a>
          〉。
        </p>
      </section>
    </div>
  );
}
