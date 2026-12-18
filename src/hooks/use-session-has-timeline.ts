"use client";

/**
 * 本会话有没有「自己的」时间线：工作面切换钮只在有时才出现。
 * 没有就不摆时间轴——一个跟这次对话无关的剪辑台摆在成片旁边就是欺骗（2026-11-29 暴君纠正）。
 * 来源两条：进会话时问网关（scope=session，只认本会话建的）；agent 本会话里建/改/切时间轴的事件（实时变 true）。
 */
import { useEffect, useState } from "react";
import { timelineApi } from "@/lib/timeline/client";
import { subscribeWorkspaceEvents } from "@/lib/timeline/workspace-bus";

export function useSessionHasTimeline(sessionId: string | null): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    if (!sessionId) return;
    let alive = true;
    timelineApi
      .list(sessionId)
      .then((r) => {
        if (alive && r.timelines.length > 0) setHas(true);
      })
      .catch(() => {
        /* 查询失败＝按没有处理，不摆空壳 */
      });
    const off = subscribeWorkspaceEvents((sid, evt) => {
      if (sid && sid !== sessionId) return;
      if (evt.name === "timeline.updated" && evt.data.actor === "agent") setHas(true);
      if (evt.name === "workspace.focus" && evt.data.surface === "timeline") setHas(true);
    });
    return () => {
      alive = false;
      off();
    };
  }, [sessionId]);
  return has;
}
