"use client";

/**
 * 工作面（画布 / 时间轴）切换：把纯 reducer（lib/timeline/workspace-state）接到 React 与 SSE 总线。
 * 规则全在 reducer 里（二选一、角标、不打断保护）；这里只负责：订阅总线、注入时间、500ms 心跳推迟的切换。
 */
import { useCallback, useEffect, useReducer, useRef } from "react";
import { subscribeWorkspaceEvents } from "@/lib/timeline/workspace-bus";
import {
  initialWorkspaceState,
  reduceWorkspace,
  type Surface,
  type WorkspaceState,
} from "@/lib/timeline/workspace-state";

export interface WorkspaceSurfaceApi {
  state: WorkspaceState;
  switchTo: (surface: Surface) => void;
  selectTimeline: (timelineId: string) => void;
  /** 时间轴内用户有任何操作（点击/拖/按键）时调用：刷新「不打断」静默期。 */
  noteUserOp: () => void;
  setDragging: (active: boolean) => void;
}

export function useWorkspaceSurface(): WorkspaceSurfaceApi {
  const [state, dispatch] = useReducer(reduceWorkspace, undefined, initialWorkspaceState);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(
    () =>
      subscribeWorkspaceEvents((_sid, evt) => {
        const now = Date.now();
        switch (evt.name) {
          case "workspace.focus":
            dispatch({ type: "agent-focus", surface: evt.data.surface, timelineId: evt.data.timeline_id, now });
            break;
          case "timeline.updated":
            if (evt.data.actor === "agent") dispatch({ type: "agent-modified", side: "timeline", timelineId: evt.data.timeline_id });
            break;
          case "canvas.ops":
          case "canvas.node.created":
          case "canvas.node.updated":
          case "canvas.node.deleted":
          case "canvas.node.connected":
            dispatch({ type: "agent-modified", side: "canvas" });
            break;
          case "turn.done":
            dispatch({ type: "turn-end" });
            break;
          default:
            break;
        }
      }),
    [],
  );

  // 推迟中的 agent 切换：静默期过后由心跳执行（只在有 pendingFocus 时跑）。
  const hasPending = state.pendingFocus !== null;
  useEffect(() => {
    if (!hasPending) return;
    const id = window.setInterval(() => dispatch({ type: "tick", now: Date.now() }), 500);
    return () => window.clearInterval(id);
  }, [hasPending]);

  const switchTo = useCallback((surface: Surface) => dispatch({ type: "user-switch", surface, now: Date.now() }), []);
  const selectTimeline = useCallback((timelineId: string) => dispatch({ type: "user-select-timeline", timelineId, now: Date.now() }), []);
  const noteUserOp = useCallback(() => dispatch({ type: "user-op", now: Date.now() }), []);
  const setDragging = useCallback((active: boolean) => dispatch({ type: "drag", active, now: Date.now() }), []);

  return { state, switchTo, selectTimeline, noteUserOp, setDragging };
}
