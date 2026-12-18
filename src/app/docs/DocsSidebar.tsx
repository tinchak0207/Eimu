"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  Box,
  CreditCard,
  History,
  Layers,
  Plug,
  Rocket,
  Settings2,
  Workflow,
} from "lucide-react";
import { cn } from "@/lib/utils";

const SECTIONS = [
  {
    label: "入门与助理",
    items: [
      { href: "/docs", label: "快速上手", icon: BookOpen },
      { href: "/docs/assistant", label: "助理设定与记忆", icon: Settings2 },
    ],
  },
  {
    label: "画布、作品与 3D",
    items: [
      { href: "/docs/workflow", label: "工作流与画布", icon: Workflow },
      { href: "/docs/director", label: "3D 导演台与桌面端", icon: Box },
      { href: "/docs/works", label: "作品审阅与分享", icon: Layers },
    ],
  },
  {
    label: "素材、计费与生态",
    items: [
      { href: "/docs/history", label: "历史素材复用", icon: History },
      { href: "/docs/billing", label: "充值、计费与团队", icon: CreditCard },
      { href: "/docs/mcp", label: "把助理带走", icon: Plug },
      { href: "/docs/api", label: "开发进阶", icon: Rocket },
    ],
  },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/docs") return pathname === "/docs";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function DocsSidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-full shrink-0 lg:sticky lg:top-24 lg:w-56" aria-label="文档目录">
      <nav className="flex flex-col gap-4">
        {SECTIONS.map((section) => (
          <div key={section.label}>
            <p className="px-3 pb-1.5 pt-1 text-ios-caption1 font-semibold tracking-wide text-[rgba(0,0,0,0.48)]">
              {section.label}
            </p>
            <ul className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
              {section.items.map((item) => {
                const active = isActive(pathname, item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href} className="shrink-0">
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center justify-center gap-2 rounded-ios-xl px-3 py-2.5 text-ios-footnote font-medium lg:justify-start lg:px-3.5",
                        active
                          ? "bg-[rgba(0,122,255,0.10)] text-ios-blue"
                          : "text-[rgba(0,0,0,0.62)] hover:bg-[rgba(0,122,255,0.06)] hover:text-[rgba(0,0,0,0.82)]",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
