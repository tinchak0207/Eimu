"use client";

/**
 * 时间轴数据层：列表、当前文档、写入（带 base_version）、撤销/重做、agent 改动的高亮差异。
 * 真源在网关；这里只持有「最近一次读到的版本」，写入成功后用响应里的 doc 覆盖，
 * 收到别处写入的 timeline.updated 时重新读取（版本单调收敛，旧版本帧丢弃）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { diffDocs, type DocDiff, type TimelineOp } from "@/lib/timeline/core";
import { timelineApi, TimelineHttpError, type TimelineDocView, type TimelineSummary } from "@/lib/timeline/client";
import { subscribeWorkspaceEvents } from "@/lib/timeline/workspace-bus";

export interface TimelineChange {
  /** 递增序号，用于让动画层识别「新的一次」 */
  seq: number;
  actor: "agent" | "human" | "system";
  added: string[];
  removed: string[];
  modified: string[];
  /** 批量过大：不逐个播放动画，整体交叉淡化 */
  bulk: boolean;
}

const BULK_THRESHOLD = 12;

export interface TimelineWorkspace {
  list: TimelineSummary[];
  doc: TimelineDocView | null;
  currentId: string | null;
  loading: boolean;
  notice: string | null;
  change: TimelineChange | null;
  canUndo: boolean;
  canRedo: boolean;
  select: (id: string) => void;
  create: (title?: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  apply: (ops: TimelineOp[], reason?: string) => Promise<boolean>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  dismissNotice: () => void;
}

function toChange(seq: number, actor: TimelineChange["actor"], d: DocDiff): TimelineChange {
  return { seq, actor, added: d.added, removed: d.removed, modified: d.modified, bulk: d.added.length + d.removed.length + d.modified.length > BULK_THRESHOLD };
}

export function useTimelineWorkspace(sessionId: string | null, projectId: string | null, active: boolean): TimelineWorkspace {
  const [list, setList] = useState<TimelineSummary[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [doc, setDoc] = useState<TimelineDocView | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [change, setChange] = useState<TimelineChange | null>(null);
  const [, bump] = useState(0);

  const docRef = useRef<TimelineDocView | null>(null);
  const idRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const pastRef = useRef<number[]>([]);
  const futureRef = useRef<number[]>([]);
  const fetchingRef = useRef(false);
  idRef.current = currentId;

  /** 唯一的落地口：版本单调（旧于当前的丢弃），同时算 diff 供动画。 */
  const adopt = useCallback((next: TimelineDocView, actor: TimelineChange["actor"], opts?: { history?: "push" | "undo" | "redo" | "none" }) => {
    const prev = docRef.current;
    if (prev && prev.id === next.id && next.version <= prev.version) return;
    if (prev && prev.id === next.id) {
      const hist = opts?.history ?? "push";
      if (hist === "push") {
        pastRef.current.push(prev.version);
        futureRef.current = [];
      } else if (hist === "undo") futureRef.current.push(prev.version);
      else if (hist === "redo") pastRef.current.push(prev.version);
      seqRef.current += 1;
      setChange(toChange(seqRef.current, actor, diffDocs(prev, next)));
    } else {
      pastRef.current = [];
      futureRef.current = [];
      setChange(null);
    }
    docRef.current = next;
    setDoc(next);
    bump((n) => n + 1);
  }, []);

  const refreshList = useCallback(async () => {
    if (!sessionId) return;
    try {
      const r = await timelineApi.list(sessionId, projectId ?? undefined);
      setList(r.timelines);
    } catch {
      /* 列表失败不挡工作面；下次事件/切换再试 */
    }
  }, [sessionId, projectId]);

  const load = useCallback(
    async (id: string, actor: TimelineChange["actor"]) => {
      if (!sessionId || fetchingRef.current) return;
      fetchingRef.current = true;
      try {
        adopt(await timelineApi.get(sessionId, id), actor);
      } catch (e) {
        if (e instanceof TimelineHttpError && e.status === 404) setNotice("这条时间线不存在或已被删除");
      } finally {
        fetchingRef.current = false;
      }
    },
    [sessionId, adopt],
  );

  // 首次进入时间轴工作面才拉列表（懒加载）
  useEffect(() => {
    if (!active || !sessionId) return;
    setLoading(true);
    void refreshList().finally(() => setLoading(false));
  }, [active, sessionId, refreshList]);

  // 列表到手后：没有选中项就选最近的一条
  useEffect(() => {
    if (!currentId && list.length > 0) setCurrentId(list[0].id);
    if (currentId && list.length > 0 && !list.some((t) => t.id === currentId)) setCurrentId(list[0].id);
  }, [list, currentId]);

  useEffect(() => {
    if (!currentId || !active) return;
    if (docRef.current?.id === currentId) return;
    void load(currentId, "system");
  }, [currentId, active, load]);

  // agent / 其他端写入：版本比本地新才重读
  useEffect(
    () =>
      subscribeWorkspaceEvents((_sid, evt) => {
        if (evt.name !== "timeline.updated") return;
        const d = evt.data;
        if (d.created || !list.some((t) => t.id === d.timeline_id)) void refreshList();
        if (d.timeline_id === idRef.current && (docRef.current?.version ?? 0) < d.version) void load(d.timeline_id, d.actor);
        else if (d.created && !idRef.current) setCurrentId(d.timeline_id);
      }),
    [list, refreshList, load],
  );

  const select = useCallback((id: string) => setCurrentId(id), []);

  const create = useCallback(
    async (title?: string) => {
      if (!sessionId) return;
      try {
        const d = await timelineApi.create(sessionId, { project_id: projectId ?? undefined, title });
        await refreshList();
        docRef.current = null;
        setCurrentId(d.id);
        adopt(d, "human");
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "新建失败");
      }
    },
    [sessionId, projectId, refreshList, adopt],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!sessionId) return;
      try {
        await timelineApi.remove(sessionId, id);
        if (idRef.current === id) {
          docRef.current = null;
          setDoc(null);
          setCurrentId(null);
        }
        await refreshList();
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "删除失败");
      }
    },
    [sessionId, refreshList],
  );

  const apply = useCallback(
    async (ops: TimelineOp[], reason?: string): Promise<boolean> => {
      const cur = docRef.current;
      if (!sessionId || !cur || ops.length === 0) return false;
      try {
        const r = await timelineApi.ops(sessionId, cur.id, cur.version, ops, reason);
        adopt(r.doc, "human");
        return true;
      } catch (e) {
        if (e instanceof TimelineHttpError && e.isConflict) {
          setNotice("时间线刚被改动，已刷新到最新，请再操作一次");
          void load(cur.id, "agent");
        } else {
          setNotice(e instanceof Error ? e.message : "修改失败");
        }
        return false;
      }
    },
    [sessionId, adopt, load],
  );

  const stepHistory = useCallback(
    async (dir: "undo" | "redo") => {
      const cur = docRef.current;
      const stack = dir === "undo" ? pastRef.current : futureRef.current;
      if (!sessionId || !cur || stack.length === 0) return;
      const target = stack[stack.length - 1];
      try {
        const r = await timelineApi.restore(sessionId, cur.id, target, cur.version);
        stack.pop();
        adopt(r.doc, "human", { history: dir });
      } catch (e) {
        if (e instanceof TimelineHttpError && e.status === 404) {
          stack.length = 0;
          setNotice("更早的版本已被清理，无法继续撤销");
        } else if (e instanceof TimelineHttpError && e.isConflict) {
          setNotice("时间线刚被改动，已刷新到最新");
          void load(cur.id, "agent");
        } else setNotice(e instanceof Error ? e.message : "撤销失败");
      }
    },
    [sessionId, adopt, load],
  );

  return {
    list,
    doc,
    currentId,
    loading,
    notice,
    change,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
    select,
    create,
    remove,
    apply,
    undo: () => stepHistory("undo"),
    redo: () => stepHistory("redo"),
    dismissNotice: () => setNotice(null),
  };
}
