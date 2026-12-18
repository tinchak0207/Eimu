import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { Box, Clapperboard, Monitor, Wrench } from "lucide-react";
import { DocScreenshot, InlineCode, KeyCard, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "3D 导演台与桌面联动 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/director` },
  openGraph: {
    title: "3D 导演台与桌面联动 | 文档中心",
    description: "3D 导演台与桌面联动 | 文档中心",
    url: "/docs/director",
  },
};

const LOCAL_FILE_PERMISSION_MODES: Array<{ title: string; subtitle: string }> = [
  {
    title: "关闭",
    subtitle: "agent 不能读取本机档案。",
  },
  {
    title: "读取允许，写入询问",
    subtitle: "已授权文件夹内直接读取；范围外或要写入时才问你。",
  },
  {
    title: "授权范围内自动",
    subtitle: "已授权文件夹内自动读取，范围外会先问你。",
  },
  {
    title: "完全访问",
    subtitle: "自动执行并同意所有扣费；整个家目录可读，敏感位置（~/.ssh、~/.aws、私钥等）仍不读取。",
  },
];

export default function DocsDirectorPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 对话内单件 3D 生成 ================= */}
      <section id="model3d" className="scroll-mt-28">
        <SectionTitle icon={Box}>对话内单件 3D 生成</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          需要单个道具、角色或工业品模型时，直接在对话里说出需求即可触发 <InlineCode>model3d_generate</InlineCode>，无需先搭复杂工程。
        </p>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="文生 3D / 图生 3D / 多视图产出 PBR GLB"
              note={
                <>
                  支持纯文本描述、单张参考图或四视图生成带 PBR 贴图的 <InlineCode>.glb</InlineCode> 网格模型。生成完成后，对话框内会直接落一张可拖拽旋转的 3D 卡片。
                </>
              }
            />
            <Step
              n="2"
              title="按需加载与下载"
              note={
                <>
                  由于带 PBR 贴图的成品 GLB 体积较大（通常数十 MB），对话中的 3D 卡片默认采用点开才加载的懒加载机制，避免页面卡顿；加载后可 360 度旋转检视，也支持直接下载原始 <InlineCode>.glb</InlineCode> 文件。
                </>
              }
            />
            <Step
              n="3"
              title="上游通道可用性说明"
              note={
                <>
                  单件 3D 生成依赖上游 3D 建模通道的实时可用性（部分上游账号同一时刻仅允许排队 1 个建模任务，单件耗时约数分钟）。如遇上游排队繁忙或通道维护，助理会如实提示，不虚报结果。
                </>
              }
            />
          </div>
          <div className="px-5 pb-6 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/director-3d-card.webp"
              alt="对话内嵌可旋转 3D 模型卡片"
              caption="对话内嵌可拖拽旋转的 3D 模型卡片与细节检视"
            />
          </div>
        </div>
      </section>

      {/* ================= 3D 导演台与全屏视口 ================= */}
      <section id="director-stage" className="scroll-mt-28">
        <SectionTitle icon={Clapperboard}>3D 导演台与全屏视口</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          复杂多镜调度（动作打斗、群戏站位、长镜头运镜）可先在三维空间里摆好白模走位与机位，再把白模关键帧直接当一等参考图送进生图或生视频管线。
        </p>

        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="Three.js 实时白模走位与全屏导演台"
              note={
                <>
                  画布内的导演台小卡（<InlineCode>DirectorMiniViewport</InlineCode>）实时渲染三维白模与摄影机视锥；点击卡片上的「在新分页开启导演台」即可进入全屏视口 <InlineCode>/director/[sessionId]</InlineCode>，跟随场景修订自动同步走位、机位与时间线。
                </>
              }
            />
            <Step
              n="2"
              title="多套机位提案与 5 镜头分镜健康检查"
              note={
                <>
                  3D 导演子助理会根据剧本给出多套不同风格的机位与运镜提案（例如克制观察、压迫跟随、运动调度），确认后写入场景时间线，并内置 5 镜头分镜健康检查（景别覆盖、轴线越轴、时长节奏与遮挡校核）。
                </>
              }
            />
            <Step
              n="3"
              title="白模关键帧直通生成参考"
              note={
                <>
                  导出预演关键帧后，画面与机位轨迹会以一等参考图身份绑定到对应生成节点（保留 <InlineCode>directorStageId</InlineCode> 与 <InlineCode>shotId</InlineCode> 溯源），确保最终出图与成片视频严格遵循你在 3D 导演台定下的构图与站位。
                </>
              }
            />
          </div>
          <div className="grid gap-4 px-5 pb-6 sm:grid-cols-2 sm:px-7 sm:pb-7">
            <DocScreenshot
              src="/docs/screenshots/director-wuxia-previz.webp"
              alt="全屏 3D 导演台白模走位与机位预演"
              caption="全屏 3D 导演台（/director/[sessionId]）：人物白模走位、机位轨迹与实时预览"
            />
            <DocScreenshot
              src="/docs/screenshots/storyboard-contact-sheet.webp"
              alt="导演台导出的分镜关键帧接触表"
              caption="从 3D 导演台导出并送入渲染管线的多镜头分镜关键帧参考"
            />
          </div>
        </div>
      </section>

      {/* ================= Blender 一键联动与 GLB 导入 ================= */}
      <section id="blender" className="scroll-mt-28">
        <SectionTitle icon={Wrench}>Blender 一键联动与 GLB 导入</SectionTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <KeyCard icon={Box} title="画布直接导入 .glb / .gltf">
            <p>
              在画布空白处右键或双击打开新建菜单，点击<strong className="font-semibold text-[rgba(0,0,0,0.78)]">「导入 3D 模型…」</strong>，选择本地 <InlineCode>.glb</InlineCode> 或 <InlineCode>.gltf</InlineCode> 文件即可直接在画布生成可旋转的 3D 场景卡节点。
            </p>
          </KeyCard>
          <KeyCard icon={Wrench} title="连接本机 Blender 插件">
            <p>
              在新建菜单点击<strong className="font-semibold text-[rgba(0,0,0,0.78)]">「连接 Blender…」</strong>生成一次性签名连接码，下载{" "}
              <a
                href="/downloads/eimu-blender-addon.py"
                download
                className="font-semibold text-ios-blue lg-transition hover:underline"
              >
                eimu-blender-addon.py
              </a>{" "}
              并在 Blender「编辑 → 偏好设置 → 插件 → 从磁盘安装」启用。粘贴连接码后，你在本地 Blender 渲染的 <InlineCode>.png</InlineCode>、<InlineCode>.mp4</InlineCode> 或导出的 <InlineCode>.glb</InlineCode> 可一键上传并自动回写当前画布。
            </p>
          </KeyCard>
        </div>
      </section>

      {/* ================= Eimu 桌面端与 UE 编辑器联动 ================= */}
      <section id="desktop" className="scroll-mt-28">
        <SectionTitle icon={Monitor}>Eimu 桌面端与 UE 编辑器联动</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          桌面客户端（<InlineCode>apps/desktop</InlineCode>）在网页体验之外提供本机文件桥接、本地多媒体处理与引擎中继能力。当前提供 <strong className="font-semibold text-[rgba(0,0,0,0.75)]">Windows 与 Linux（AppImage）</strong> 安装包，macOS 版本暂不可用；Blender 与 UE 联动均需本机预先装有对应桌面软件。
        </p>

        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="本机文件读写权限 4 档控制"
              note={
                <>
                  在桌面端登录并打开助理输入框底部的「本机文件权限」开关（紧邻思考级别右侧），可先选择要授权的本机文件夹，并按需切换以下 4 档权限：
                  <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {LOCAL_FILE_PERMISSION_MODES.map((m) => (
                      <li key={m.title} className="rounded-ios-2xl bg-[rgba(0,0,0,0.03)] p-3 text-ios-caption1 leading-relaxed">
                        <span className="font-semibold text-[rgba(0,0,0,0.82)]">{m.title}：</span>
                        <span className="text-[rgba(0,0,0,0.58)]">{m.subtitle}</span>
                      </li>
                    ))}
                  </ul>
                </>
              }
            />
            <Step
              n="2"
              title="本机 ffmpeg 抽帧与视频转码"
              note={
                <>
                  桌面壳内置本地媒体工作线程，可调用本机 <InlineCode>ffmpeg</InlineCode> / <InlineCode>ffprobe</InlineCode> 完成大视频抽帧与多格式转码（mp4 / webm / mkv / mov，支持硬件编码与分辨率裁切），无需把数 GB 原始素材先传到云端再处理。
                </>
              }
            />
            <Step
              n="3"
              title="UE 编辑器设备桥接中继（ue_mcp）"
              note={
                <>
                  桌面端通过装置桥接中继工具 <InlineCode>ue_mcp</InlineCode>，将云端助理发出的 MCP JSON-RPC 指令安全转发至你本机回环地址上运行的 Unreal Engine 编辑器，让助理直接协同读取场景信息与执行受控编辑器操作。
                </>
              }
            />
          </div>
        </div>
      </section>
    </div>
  );
}
