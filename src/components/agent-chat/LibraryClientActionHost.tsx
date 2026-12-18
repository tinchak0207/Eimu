"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { usePathname, useRouter } from "next/navigation";
import { tryAuthHeaders, requestSseTicket, buildEventsUrl, isTerminalAuthError } from "@/lib/agent/agent-chat-client";
import { requestAgentSurfaceAction } from "@/lib/agent/agent-surface-actions";
import { LIBRARY_ACTION_EVENT, LIBRARY_READY_EVENT, LIBRARY_CANCEL_EVENT, dispatchLibraryClientAction, dispatchLibraryCancellation, registerLibraryReadyAction, type LibraryClientAction } from "@/lib/library/client-actions";
import { dispatchLibraryCanvasAction, LIBRARY_CANVAS_ACTIONS, type LibraryCanvasActionName } from "@/lib/library/canvas-actions";
import { submitLibraryHistoryReruns } from "@/lib/library/history-rerun-submit";
import { exportHistoryCsv, exportHistoryJson, exportHistoryZip, entrySrc } from "@/lib/media/history-export";
import { normalizeHistoryEntry, type HistoryEntry } from "@/lib/media/history-types";
import { imageHelpers } from "@/lib/media/image-helpers";

type Pending = LibraryClientAction & { owner: number; claimId?: string; target?: string; started?: boolean; result?: { ok: boolean; result: unknown } };
const KEY = "eimu:library-action-outbox";
const NAVIGATION = new Set(["open_history", "open_assets", "open_conversations", "open_project", "open_conversation"]);
const operationKey = (p: Pick<Pending, "id" | "sessionId">) => `${p.sessionId}:${p.id}`;
const executionKey = (p: Pending) => `${operationKey(p)}:${p.attempt ?? 0}`;
const validId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,200}$/.test(id);

/** Persistent layout host: the source chat can unmount before the destination confirms execution. */
export default function LibraryClientActionHost() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading } = useAuth();
  const ownerRef = useRef<number | null>(null);
  ownerRef.current = user?.id ?? null;
  const pending = useRef<Pending | null>(null);
  const operations = useRef(new Map<string, Pending>());
  const [source, setSource] = useState<{ sessionId: string; owner: number; eventId?: number } | null>(null);
  const busy = useRef(new Set<string>());
  const authWasReady = useRef(false);
  const persist = (p: Pending) => {
    operations.current.set(operationKey(p), p);
    if (!pending.current || pending.current.id === p.id) { pending.current = p; sessionStorage.setItem(KEY, JSON.stringify(p)); }
    sessionStorage.setItem(`${KEY}:pending`, JSON.stringify([...operations.current.values()]));
  };
  const ack = async (ok: boolean, result: unknown, operation?: Pick<Pending, "id" | "sessionId" | "attempt">) => {
    const p = operation ? operations.current.get(operationKey(operation)) : pending.current;
    const headers = tryAuthHeaders();
    if (!p || !headers || ownerRef.current !== p.owner || (operation && (operation.id !== p.id || operation.sessionId !== p.sessionId || (operation.attempt ?? 0) !== (p.attempt ?? 0)))) return;
    persist({ ...p, result: { ok, result } });
    const receipts = JSON.parse(sessionStorage.getItem(`${KEY}:receipts`) || "{}");
    receipts[`${p.owner}:${p.sessionId}:${p.id}`] = { ok, result, attempt: p.attempt ?? 0 };
    sessionStorage.setItem(`${KEY}:receipts`, JSON.stringify(Object.fromEntries(Object.entries(receipts).slice(-100))));
    const response = await fetch(`/api/agent/sessions/${encodeURIComponent(p.sessionId)}/library/action-result`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, attempt: p.attempt ?? 0, ok, result }) });
    const afterAck = operations.current.get(operationKey(p));
    if (response.ok && afterAck && (afterAck.attempt ?? 0) === (p.attempt ?? 0)) {
      operations.current.delete(operationKey(p)); busy.current.delete(executionKey(p));
      sessionStorage.setItem(`${KEY}:pending`, JSON.stringify([...operations.current.values()]));
      if (pending.current?.id === p.id) { sessionStorage.removeItem(KEY); pending.current = null; }
    }
  };
  const readEntries = async (ids: unknown): Promise<HistoryEntry[]> => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some((id) => !validId(id))) throw new Error("ids 必须是1至200个记录ID");
    const headers = tryAuthHeaders();
    if (!headers) throw new Error("登录失效");
    return Promise.all(ids.map(async (id) => {
      const response = await fetch(`/api/history/${encodeURIComponent(id)}`, { headers });
      if (!response.ok) throw new Error(`记录不可读取：${id}`);
      const data = await response.json();
      const entry = normalizeHistoryEntry(data.data, "server");
      if (!entry) throw new Error("记录格式无效");
      return entry;
    }));
  };
  const execute = async (p: Pending) => {
    if (p.owner !== ownerRef.current) return;
    if ((p.started && !p.result) || busy.current.has(executionKey(p))) return;
    p = { ...p, claimId: p.claimId ?? crypto.randomUUID() };
    persist(p);
    busy.current.add(executionKey(p));
    try {
      const headers = tryAuthHeaders();
      if (!headers) return;
      p = { ...p, claimId: p.claimId ?? crypto.randomUUID() };
      persist(p);
      const response = await fetch(`/api/agent/sessions/${encodeURIComponent(p.sessionId)}/library/action-result`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, attempt: p.attempt ?? 0, command: "claim", claimId: p.claimId }) });
      const proof = await response.json();
      if (ownerRef.current !== p.owner || !operations.current.has(operationKey(p)) || (operations.current.get(operationKey(p))?.attempt ?? 0) !== (p.attempt ?? 0)) return;
      if (!response.ok || !proof.ok) { await ack(false, { status: "unknown", reason: "execution_claim_unconfirmed" }, p); return; }
      if (!["pending", "unknown"].includes(proof.status)) {
        operations.current.delete(operationKey(p));
        sessionStorage.setItem(`${KEY}:pending`, JSON.stringify([...operations.current.values()]));
        if (pending.current?.id === p.id && pending.current.sessionId === p.sessionId) { pending.current = null; sessionStorage.removeItem(KEY); }
        return;
      }
      if (proof.action !== p.action || JSON.stringify(proof.params) !== JSON.stringify(p.params)) { await ack(false, { status: "unknown", reason: "operation_contract_mismatch" }, p); return; }
      if (p.result && (!NAVIGATION.has(p.action) || p.result.ok)) { await ack(p.result.ok, p.result.result, p); return; }
      if (NAVIGATION.has(p.action)) { p = { ...p, result: undefined }; persist(p); }
    } catch {
      await ack(false, { status: "unknown", reason: "execution_claim_unconfirmed" }, p);
      return;
    } finally { busy.current.delete(executionKey(p)); }
    const params = p.params;
    if ((LIBRARY_CANVAS_ACTIONS as readonly string[]).includes(p.action)) {
      if (!validId(params.projectId)) throw new Error("缺少真实项目ID");
      if (p.started || busy.current.has(executionKey(p))) return;
      busy.current.add(executionKey(p)); persist({ ...p, started: true });
      const result = await dispatchLibraryCanvasAction({ operationId: p.id, ownerId: p.owner, projectId: params.projectId, action: p.action as LibraryCanvasActionName, params });
      await ack(result.status === "completed", result, p);
      return;
    }
    if (p.action === "rerun_history") {
      if (p.started || busy.current.has(executionKey(p))) return;
      if (!validId(params.id) || !Number.isInteger(params.count) || Number(params.count) < 1 || Number(params.count) > 8) throw new Error("重跑源ID或组数无效");
      busy.current.add(executionKey(p));
      const headers = tryAuthHeaders();
      if (!headers) throw new Error("登录失效");
      const response = await fetch(`/api/history/${encodeURIComponent(params.id)}/rerun-prepare`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ ...(params.overrides as object ?? {}), count: params.count }) });
      const fresh = await response.json();
      if (!response.ok || !fresh.success || fresh.totalCoins > Number(params.approvedCoins) || JSON.stringify(fresh.plan) !== JSON.stringify(params.approvedPlan)) throw new Error("原配方或当前报价已变化；未提交，须重新取得授权");
      if (!operations.current.has(operationKey(p)) || ownerRef.current !== p.owner) return;
      persist({ ...p, started: true });
      const receipts = await submitLibraryHistoryReruns({ plan: fresh.plan, count: Number(params.count), operationId: p.id, headers, stillAuthorized: () => operations.current.has(operationKey(p)) && ownerRef.current === p.owner, onReceipt: (receipts) => {
        if (operations.current.has(operationKey(p))) persist({ ...p, started: true, params: { ...p.params, receipts } });
        // Each accepted job is registered immediately; cancellation never erases an accepted receipt.
        if (ownerRef.current === p.owner) void fetch(`/api/agent/sessions/${encodeURIComponent(p.sessionId)}/library/action-result`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, ok: false, progress: true, result: { status: "submitting", receipts } }) });
      } });
      const result = { status: receipts.some((r) => r.status === "unknown") ? "unknown" : "submitted", sourceId: params.id, receipts, completed: false };
      // Explicit receipt ACK records unknown submissions; it never turns accepted into completed.
      await ack(receipts.every((r) => r.status === "accepted"), result, p);
      return;
    }
    if (p.action === "export_history" || p.action === "download_history") {
      // Do not repeat a browser download when an SSE frame is replayed.
      if (busy.current.has(executionKey(p))) return;
      if (p.started) return; // A crash after download is unknown, never repeat the side effect.
      busy.current.add(executionKey(p));
      persist({ ...p, started: true });
      try {
        const entries = await readEntries(p.action === "download_history" ? [params.id] : params.ids);
        if (ownerRef.current !== p.owner || !operations.current.has(operationKey(p))) return;
        if (p.action === "download_history") {
          const url = entrySrc(entries[0]);
          if (!url) throw new Error("记录没有可下载媒体");
          await imageHelpers.download(url, entries[0].modelId ?? "media");
          await ack(true, { status: "download_requested", id: entries[0].id }, p);
        } else if (params.format === "zip") {
          const result = await exportHistoryZip(entries);
          await ack(result.exported > 0, { status: "download_requested", ...result }, p);
        } else if (params.format === "csv" || params.format === "json") {
          if (params.format === "csv") exportHistoryCsv(entries); else exportHistoryJson(entries);
          await ack(true, { status: "download_requested", format: params.format, entries: entries.length }, p);
        } else throw new Error("format 仅允许json/csv/zip");
      } catch (e) { await ack(false, { error: e instanceof Error ? e.message : "客户端动作失败" }, p); }
      return;
    }
    let target: string;
    if (p.action === "open_project" && validId(params.projectId)) target = `/works?open=${encodeURIComponent(params.projectId)}`;
    else if (p.action === "open_conversation" && validId(params.sessionId)) {
      if (window.location.pathname === "/" && requestAgentSurfaceAction("open-conversation", { sessionId: params.sessionId })) return;
      target = `/?agent=1&session=${encodeURIComponent(params.sessionId)}`;
    }
    else if (p.action === "open_assets" || p.action === "open_conversations" || p.action === "open_history") {
      target = "/?agent=1";
      if (window.location.pathname === "/") {
        if (requestAgentSurfaceAction(p.action === "open_assets" ? "open-assets" : p.action === "open_history" ? "open-generation-history" : "open-history")) return;
      }
    } else throw new Error("不支持的客户端操作或ID无效");
    persist({ ...p, target });
    router.push(target);
  };
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(`${KEY}:pending`) || "[]") as Pending[];
      for (const p of stored) operations.current.set(operationKey(p), p);
      const raw = sessionStorage.getItem(KEY);
      if (raw) { pending.current = JSON.parse(raw); if (pending.current) { operations.current.set(operationKey(pending.current), pending.current); registerLibraryReadyAction(pending.current); } }
      const savedSource = JSON.parse(sessionStorage.getItem(`${KEY}:source`) || "null");
      if (savedSource) setSource(savedSource);
      else {
        const last = Object.keys(JSON.parse(sessionStorage.getItem(`${KEY}:receipts`) || "{}")).at(-1)?.split(":");
        if (last && last.length === 3 && /^[0-9a-f-]{36}$/i.test(last[1])) setSource({ owner: Number(last[0]), sessionId: last[1] });
      }
    } catch { sessionStorage.removeItem(KEY); }
    const receive = (event: Event) => {
      const value = (event as CustomEvent<LibraryClientAction>).detail;
      const owner = ownerRef.current;
      if (owner === null) return;
      const nextSource = { sessionId: value.sessionId, owner, eventId: value.eventId };
      sessionStorage.setItem(`${KEY}:source`, JSON.stringify(nextSource));
      setSource((old) => old?.sessionId === nextSource.sessionId && old.owner === owner ? old : nextSource);
      let saved;
      try { saved = JSON.parse(sessionStorage.getItem(`${KEY}:receipts`) || "{}")[`${owner}:${value.sessionId}:${value.id}`]; } catch { /* Broken cache is not a success receipt. */ }
      const existing = operations.current.get(operationKey(value));
      if (existing && (existing.attempt ?? 0) > (value.attempt ?? 0)) return;
      const p: Pending = existing && (existing.attempt ?? 0) === (value.attempt ?? 0) ? existing : { ...value, owner, ...(saved && (saved.attempt ?? 0) === (value.attempt ?? 0) ? { result: saved } : {}) };
      pending.current = p;
      persist(p);
      registerLibraryReadyAction(p);
      void execute(p).catch((e) => ack(false, { status: "unknown", reason: "client_execution_unconfirmed", error: e.message }, p));
    };
    const ready = (event: Event) => {
      const detail = (event as CustomEvent<{ action: string; params: Record<string, unknown> }>).detail;
      const p = operations.current.get(`${detail.params.sourceSessionId}:${detail.params.operationId}`);
      if (!p || detail.action !== p.action) return;
      if (detail.params.operationId !== p.id || detail.params.sourceSessionId !== p.sessionId || detail.params.ownerId !== p.owner) return;
      if (detail.params.attempt !== (p.attempt ?? 0)) return;
      const key = p.action === "open_project" ? "projectId" : p.action === "open_conversation" ? "sessionId" : null;
      if (key && detail.params[key] !== p.params[key]) return;
      void ack(true, { status: "executed", ...detail.params }, p);
    };
    window.addEventListener(LIBRARY_ACTION_EVENT, receive);
    window.addEventListener(LIBRARY_READY_EVENT, ready);
    const cancel = (event: Event) => {
      const value = (event as CustomEvent<{ sessionId: string; id: string }>).detail;
      const p = operations.current.get(operationKey(value));
      if (!p || p.sessionId !== value.sessionId || p.owner !== ownerRef.current) return;
      operations.current.delete(operationKey(value)); busy.current.delete(operationKey(value));
      sessionStorage.setItem(`${KEY}:pending`, JSON.stringify([...operations.current.values()]));
      if (pending.current?.id === value.id) { pending.current = null; sessionStorage.removeItem(KEY); }
    };
    window.addEventListener(LIBRARY_CANCEL_EVENT, cancel);
    return () => { window.removeEventListener(LIBRARY_ACTION_EVENT, receive); window.removeEventListener(LIBRARY_READY_EVENT, ready); window.removeEventListener(LIBRARY_CANCEL_EVENT, cancel); };
    // The persistent host uses current refs; the navigation effect below follows pathname changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (isLoading) return;
    if (!user && !authWasReady.current) return;
    if (user) authWasReady.current = true;
    const current = pending.current;
    if ((current && current.owner !== (user?.id ?? null)) || [...operations.current.values()].some((p) => p.owner !== (user?.id ?? null))) {
      pending.current = null;
      busy.current.clear();
      operations.current.clear();
      sessionStorage.removeItem(KEY);
      sessionStorage.removeItem(`${KEY}:pending`);
    }
    const savedSource = source ?? (() => { try { return JSON.parse(sessionStorage.getItem(`${KEY}:source`) || "null"); } catch { return null; } })();
    if (savedSource && savedSource.owner !== (user?.id ?? null)) { setSource(null); sessionStorage.removeItem(`${KEY}:source`); }
    for (const p of operations.current.values()) if (p.result && p.owner === ownerRef.current) void execute(p).catch(() => {});
  }, [user?.id, isLoading]);
  // A single action-only source survives route and chat changes. Transcript SSE
  // remains separate; duplicate action frames share the same operation identity.
  useEffect(() => {
    if (isLoading || !source || source.owner !== user?.id) return;
    const owner = source.owner;
    const sessionId = source.sessionId;
    let stopped = false;
    let stream: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let backoff = 1000;
    let cursor = source.eventId;
    const current = () => !stopped && ownerRef.current === owner;
    const schedule = () => { if (current()) { timer = setTimeout(() => void connect(), backoff); backoff = Math.min(backoff * 2, 30_000); } };
    const connect = async () => {
      if (!current()) return;
      try {
        const ticket = await requestSseTicket(sessionId);
        if (!current()) return;
        stream = new EventSource(buildEventsUrl(ticket.events_url, ticket.ticket, cursor));
        stream.onopen = () => { backoff = 1000; console.info("[library-action] source-connected", { sessionId, cursor }); };
        stream.addEventListener("tool.progress", (event) => {
          if (!current()) return;
          const message = event as MessageEvent;
          try {
            const payload = JSON.parse(message.data);
            if (payload.tool !== "library_history") return;
            if (payload.library_action) console.info("[library-action] action-received", { id: payload.library_action.id, attempt: payload.library_action.attempt ?? 0 });
            const eventId = Number(message.lastEventId);
            if (Number.isSafeInteger(eventId) && eventId > 0) cursor = eventId;
            sessionStorage.setItem(`${KEY}:source`, JSON.stringify({ owner, sessionId, eventId: cursor }));
            if (payload.library_action) dispatchLibraryClientAction(sessionId, payload.library_action, cursor);
            if (typeof payload.library_cancel?.id === "string") dispatchLibraryCancellation(sessionId, payload.library_cancel.id);
          } catch { /* Malformed frames cannot execute actions. */ }
        });
        stream.onerror = () => { stream?.close(); stream = null; schedule(); };
      } catch (error) { if (!isTerminalAuthError(error)) schedule(); }
    };
    void connect();
    return () => { stopped = true; stream?.close(); if (timer) clearTimeout(timer); };
  }, [source?.sessionId, source?.owner, user?.id, isLoading]);
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    if (p.result) { void execute(p).catch(() => {}); return; }
    if ((p.action === "open_assets" || p.action === "open_conversations" || p.action === "open_history") && pathname === "/") {
      const timer = window.setTimeout(() => { requestAgentSurfaceAction(p.action === "open_assets" ? "open-assets" : p.action === "open_history" ? "open-generation-history" : "open-history"); }, 300);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, user?.id]);
  return null;
}
