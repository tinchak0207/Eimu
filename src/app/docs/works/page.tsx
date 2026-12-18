import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { Film, FolderKanban, Music2, Share2 } from "lucide-react";
import { DocScreenshot, InlineCode, KeyCard, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "作品审阅、赏阅与分享 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/works` },
  openGraph: {
    title: "作品审阅、赏阅与分享 | 文档中心",
    description: "作品审阅、赏阅与分享 | 文档中心",
    url: "/docs/works",
  },
};

const SHOT_STATES: Array<{ label: string; desc: string }> = [
  { label: "可直接用", desc: "当前版本与最新分镜输入一致，已生成可用成片或关键帧。" },
  { label: "改过，旧稿待重做", desc: "上游台词或镜头描述改过，当前仍保留旧版成品，等待你重跑或改用新版。" },
  { label: "生成中", desc: "任务正在队列或渲染中，完成后自动更新状态。" },
  { label: "失败，可单独补跑", desc: "仅这一镜失败，可单独重新生成，不影响同集其他已出镜头。" },
  { label: "还没出", desc: "已建镜位占位但尚未生成成片。" },
];

export default function DocsWorksPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 「资料库」三段入口与「项目」侧栏 ================= */}
      <section id="library-projects" className="scroll-mt-28">
        <SectionTitle icon={FolderKanban}>「资料库」三段入口与「项目」侧栏</SectionTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <KeyCard icon={FolderKanban} title="左上角「资料库」（对话 | 作品 | 资产）">
            <p>
              AI 助理界面左上角收拢为一颗「资料库」按钮，点开后通过顶部分段在
              <strong className="font-semibold text-[rgba(0,0,0,0.78)]">「对话」「作品」「资产」</strong>
              之间直接切换：对话切回历史会话，作品进入 <InlineCode>/works</InlineCode> 审阅镜头与整片，资产打开个人与项目素材库。
            </p>
          </KeyCard>
          <KeyCard icon={FolderKanban} title="右上角「项目」侧栏">
            <p>
              对话与画布按<strong className="font-semibold text-[rgba(0,0,0,0.78)]">「项目」</strong>一层归档管理。打开右上角「项目」侧栏，可以按项目分组浏览关联会话、行内直接重命名项目，或将阶段性完结的项目软归档折入「已归档」分区，不污染活跃列表。
            </p>
          </KeyCard>
        </div>
      </section>

      {/* ================= 「我的作品」(/works) ================= */}
      <section id="works" className="scroll-mt-28">
        <SectionTitle icon={Film}>「我的作品」（/works）：审阅、选版与分享</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          无论在电脑还是手机浏览器打开 <InlineCode>/works</InlineCode>，都可以直接导入剧本、盯每一镜的状态、局部采纳版本，或发给朋友接着改。
        </p>

        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="已有剧本？直接导入（不改台词、不花钱）"
              note={
                <>
                  作品列表顶部提供<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「已有剧本？直接导入」</strong>输入框，单次上限 <strong className="font-semibold text-[rgba(0,0,0,0.72)]">20,000 字</strong>。系统按原文切分场次与镜头，台词一字不改，导入本身不扣费；导入后可带第 1 镜草稿回助理先试画面风格，满意再铺整剧。
                </>
              }
            />
            <Step
              n="2"
              title="按集筛选与 5 种镜头状态"
              note={
                <>
                  多集项目支持顶部分集胶囊筛选（显示每集已就绪镜数），每张镜头卡清晰标注 5 种状态；当重新生成出了比当前采用更匹配的新版本时，会醒目提示<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「新版等你选」</strong>：
                  <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {SHOT_STATES.map((s) => (
                      <li key={s.label} className="rounded-ios-2xl bg-[rgba(0,0,0,0.03)] p-3 text-ios-caption1 leading-relaxed">
                        <span className="font-semibold text-[rgba(0,0,0,0.82)]">{s.label}：</span>
                        <span className="text-[rgba(0,0,0,0.58)]">{s.desc}</span>
                      </li>
                    ))}
                  </ul>
                </>
              }
            />
            <Step
              n="3"
              title="单镜对照与局部采纳：只换这一镜"
              note={
                <>
                  点开任意一镜即可并排对照「当前采用」与所有历史版本或生成候选，点击<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「用这条」</strong>只替换这一镜，同项目的其余镜头、台词与配乐原封不动。觉得还要微调，点<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「说一句改这镜」</strong>会直接带上镜号与镜头摘要回到助理输入框；页面同时支持单镜与导出整片的在线播放和下载。
                </>
              }
            />
            <Step
              n="4"
              title="公开分享与读者复刻：发布给朋友（可接着做）"
              note={
                <>
                  点击<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「发布给朋友（可接着做）」</strong>会为当前这一刻的作品生成不可变只读快照链接（<InlineCode>/works?share=&lt;id&gt;</InlineCode>）；之后你继续修改原项目，不影响已发出去的这一份，也可随时点击「撤销」使链接失效。登录后的访客打开分享链接，点击<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「复制成我的项目，接着做」</strong>，即可花费归零克隆出自己的独立项目并继续创作。
                </>
              }
            />
          </div>
        </div>
      </section>

      {/* ================= 赏阅独立舞台 (/view) ================= */}
      <section id="viewer" className="scroll-mt-28">
        <SectionTitle icon={Music2}>赏阅独立舞台（/view）</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          赏阅页面（<InlineCode>/view</InlineCode>）是免登录的独立全屏欣赏页，统一承载单张图片、视频、音频、文档与 3D 模型资产，去除多余编辑控件，只保留成品本身。
        </p>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="音频自动进入沉浸式听歌舞台"
              note={
                <>
                  当资产类型为音频或配乐时，赏阅自动切换为沉浸听歌舞台：整面由封面高斯提取的糊色渐变背景、大尺寸专辑封面、细进度条、逐行或逐字高亮滚动歌词（支持点击任意一句歌词立即跳转）、以及 <strong className="font-semibold text-[rgba(0,0,0,0.72)]">±15 秒</strong> 快进与快退按钮。
                </>
              }
            />
            <Step
              n="2"
              title="三层下载兜底"
              note={
                <>
                  在任何入口打开赏阅点击下载时，均走「直连 fetch 避开无 CORS 缓存 → 同源代理接口 → 原生下载标签」三级兜底逻辑，确保免登录分享的音频与图片同样可稳定保存到本地。
                </>
              }
            />
          </div>
          <div className="px-5 pb-6 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/viewer-audio-stage.webp"
              alt="赏阅沉浸式听歌舞台截图"
              caption="赏阅（/view）沉浸式听歌舞台：封面高斯背景、居中高亮歌词与播放控制"
            />
          </div>
        </div>
      </section>

      {/* ================= 单图公开分享 (/p/[shareId]) 与做同款 ================= */}
      <section id="public-share" className="scroll-mt-28">
        <SectionTitle icon={Share2}>单图公开分享（/p/[shareId]）与「做同款」</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="不可枚举短链、隐私可控、撤销即刻 404"
              note={
                <>
                  在历史记录或作品灯箱中生成的单图分享链接位于 <InlineCode>/p/[shareId]</InlineCode>（不可枚举短链，默认不进搜索引擎索引）。分享时你可以选择<strong className="font-semibold text-[rgba(0,0,0,0.72)]">隐藏提示词</strong>——隐藏后页面正文与社交预览元数据都不会透出提示词；一旦撤销分享，该链接立刻返回 404，不保留缓存残影。
                </>
              }
            />
            <Step
              n="2"
              title="访客一键「做同款」"
              note={
                <>
                  看到公开分享的好图时，访客点击主按钮<strong className="font-semibold text-[rgba(0,0,0,0.72)]">「做同款」</strong>，页面会将该作品的模型、画幅比例以及（若作者公开的）提示词参数直接注入首页助理输入框，一步开启自己的同款创作。
                </>
              }
            />
          </div>
        </div>
      </section>
    </div>
  );
}
