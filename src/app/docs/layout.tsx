import type { Metadata } from "next";
import { DocsSidebar } from "./DocsSidebar";

export const metadata: Metadata = {
  title: "AI 助理快速上手 | 文档中心",
  description:
    "面向 AI 助理用户的九篇完整文档：快速上手与一轮对话流程，涵盖助理设定与记忆、工作流与画布、3D 导演台与桌面端、作品审阅与分享、历史素材复用、充值计费与团队席位、把助理带走（MCP 接入）以及开发进阶 B 端 API 参考。",
};

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="page-shell relative pt-24 pb-20">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-10">
        <DocsSidebar />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}