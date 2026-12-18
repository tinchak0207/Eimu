"use client";

import { Check, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { TimelineSummary } from "@/lib/timeline/client";
import { badgeLabel } from "@/lib/timeline/workspace-state";
import { Popover } from "@/components/library/library-kit";

/** 标题下拉：列出本项目所有时间线，可新建、改名；删除需二次确认（PRD 3.5）。非当前时间线被 agent 改动时显示数字角标。 */
export function TimelinePicker({
  list,
  currentId,
  title,
  badges,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: {
  list: TimelineSummary[];
  currentId: string | null;
  title: string;
  badges: Record<string, number>;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onRename: (title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const others = Object.entries(badges).filter(([id, n]) => id !== currentId && n > 0).reduce((a, [, n]) => a + n, 0);

  useEffect(() => setDraft(title), [title]);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setConfirmId(null);
      }
    };
    window.addEventListener("pointerdown", h);
    return () => window.removeEventListener("pointerdown", h);
  }, [open]);

  const commit = () => {
    setEditing(false);
    const t = draft.trim();
    if (t && t !== title) onRename(t);
    else setDraft(title);
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      {editing ? (
        <input
          autoFocus
          value={draft}
          maxLength={80}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(title);
              setEditing(false);
            }
          }}
          aria-label="时间线名称"
          className="h-11 w-56 rounded-full bg-black/[0.05] px-4 text-ios-subhead font-semibold text-black/85 outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      ) : (
        <div className="flex items-center">
          <button
            type="button"
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen((v) => !v)}
            className="relative inline-flex h-11 max-w-[16rem] cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-ios-subhead font-semibold text-black/85 transition-colors hover:bg-black/[0.05] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <span className="truncate">{title || "时间线"}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-black/40" aria-hidden="true" />
            {others > 0 ? (
              <span className="timeline-badge-pop absolute -right-0.5 -top-0.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-destructive px-1 text-[0.6875rem] font-semibold leading-none text-destructive-foreground ring-2 ring-white">
                {badgeLabel(others)}
              </span>
            ) : null}
          </button>
          <button type="button" aria-label="重命名时间线" onClick={() => setEditing(true)} className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-black/40 transition-colors hover:bg-black/[0.05] hover:text-black/75 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {open ? (
        <Popover label="时间线" className="left-0 top-12">
          <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {list.map((t) => {
              const n = badgeLabel(badges[t.id] ?? 0);
              const on = t.id === currentId;
              return (
                <li key={t.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(t.id);
                      setOpen(false);
                    }}
                    className={cn("flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-3 text-left text-ios-subhead transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30", on ? "bg-black/[0.06] font-semibold text-black/90" : "text-black/70 hover:bg-black/[0.04]")}
                  >
                    {on ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : <span className="w-4 shrink-0" />}
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    {n ? <span className="flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-destructive px-1 text-[0.6875rem] font-semibold leading-none text-destructive-foreground">{n}</span> : null}
                    <span className="shrink-0 text-ios-caption1 tabular-nums text-black/40">{t.duration.toFixed(0)}s</span>
                  </button>
                  {confirmId === t.id ? (
                    <button type="button" onClick={() => { setConfirmId(null); setOpen(false); onDelete(t.id); }} className="h-11 shrink-0 cursor-pointer rounded-full px-3 text-ios-footnote font-semibold text-destructive hover:bg-destructive/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                      确认删除
                    </button>
                  ) : (
                    <button type="button" aria-label={`删除 ${t.title}`} onClick={() => setConfirmId(t.id)} className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-black/35 transition-colors hover:bg-black/[0.05] hover:text-black/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={() => { setOpen(false); onCreate(); }} className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-black/[0.05] text-ios-subhead font-medium text-black/80 transition-colors hover:bg-black/[0.09] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建时间线
          </button>
        </Popover>
      ) : null}
    </div>
  );
}
