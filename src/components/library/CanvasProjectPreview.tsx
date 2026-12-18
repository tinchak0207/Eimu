"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Layers } from "lucide-react";
import { BoardMosaic, statOf, type BoardStat } from "@/components/canvas/CanvasBoardOverview";
import { nodeColor } from "@/components/canvas/CanvasMiniMap";
import { authHeaders, fetchCanvasProject, listCanvasProjects } from "@/lib/canvas/client";
import { computeWorldBounds } from "@/lib/canvas/layout";
import { CanvasNodeType, type CanvasNode, type CanvasProject } from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

const DEFAULT_BOX = { width: 220, height: 128 };
const MINIMAP_PAD = 100;

const projectCache = new Map<string, CanvasProject>();
const statCache = new Map<string, BoardStat>();
const singleFetching = new Set<string>();
const singleFailed = new Set<string>();
const listeners = new Set<() => void>();

let cachedScope: string | null = null;
let listLoaded = false;
let listPromise: Promise<void> | null = null;

function currentScope(): string | null {
  return authHeaders()?.["x-user-id"] ?? null;
}

function syncScope(): void {
  const scope = currentScope();
  if (scope === cachedScope) return;
  cachedScope = scope;
  projectCache.clear();
  statCache.clear();
  singleFetching.clear();
  singleFailed.clear();
  listLoaded = false;
  listPromise = null;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function storeProject(project: CanvasProject): void {
  projectCache.set(project.id, project);
  statCache.set(project.id, statOf(Array.isArray(project.nodes) ? project.nodes : []));
}

export function subscribeProjectPreviews(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedProjectStat(projectId: string): BoardStat | null {
  syncScope();
  return statCache.get(projectId) ?? null;
}

export async function loadProjectCache(): Promise<void> {
  syncScope();
  if (listLoaded) return;
  if (!listPromise) {
    const scopeAtStart = cachedScope;
    listPromise = listCanvasProjects()
      .then((res) => {
        if (currentScope() !== scopeAtStart) return;
        if (res.ok && Array.isArray(res.data)) {
          listLoaded = true;
          for (const project of res.data) {
            if (project?.id) storeProject(project);
          }
          notify();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        listPromise = null;
      });
  }
  await listPromise;
}

function ensureSingleProject(projectId: string): void {
  syncScope();
  if (projectCache.has(projectId) || singleFetching.has(projectId) || singleFailed.has(projectId)) return;
  const scopeAtStart = cachedScope;
  singleFetching.add(projectId);
  void fetchCanvasProject(projectId)
    .then((res) => {
      if (currentScope() !== scopeAtStart) return;
      if (res.ok && res.data) {
        storeProject(res.data);
      } else {
        singleFailed.add(projectId);
      }
      notify();
    })
    .catch(() => {
      if (currentScope() === scopeAtStart) {
        singleFailed.add(projectId);
        notify();
      }
    })
    .finally(() => {
      singleFetching.delete(projectId);
    });
}

export function useProjectPreviewVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeProjectPreviews(() => setVersion((v) => v + 1)), []);
  return version;
}

function previewNodeBackground(node: CanvasNode): string {
  const status = node.metadata?.status;
  if (status === "success" || status === "loading" || status === "error") {
    return nodeColor(status);
  }
  if (node.type === CanvasNodeType.Group) {
    return "rgba(120,120,128,0.08)";
  }
  return "rgba(255,255,255,0.74)";
}

function CanvasNodesMiniPreview({ nodes, className }: { nodes: CanvasNode[]; className?: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState(DEFAULT_BOX);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBox((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { orderedNodes, bounds, scale, offsetX, offsetY } = useMemo(() => {
    const b = computeWorldBounds(nodes, MINIMAP_PAD);
    const rawScale = b.width > 0 && b.height > 0 ? Math.min(box.width / b.width, box.height / b.height) : 1;
    const s = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1;
    const ox = (box.width - b.width * s) / 2;
    const oy = (box.height - b.height * s) / 2;
    const sorted = [...nodes].sort((a, z) => {
      const ag = a.type === CanvasNodeType.Group ? 0 : 1;
      const zg = z.type === CanvasNodeType.Group ? 0 : 1;
      return ag - zg;
    });
    return { orderedNodes: sorted, bounds: b, scale: s, offsetX: ox, offsetY: oy };
  }, [nodes, box]);

  return (
    <div ref={containerRef} className={cn("relative h-32 w-full overflow-hidden bg-[rgba(120,120,128,0.06)]", className)} aria-hidden="true">
      {orderedNodes.map((n) => {
        const left = offsetX + (n.position.x - bounds.minX) * scale;
        const top = offsetY + (n.position.y - bounds.minY) * scale;
        const width = Math.max(5, (n.width || 240) * scale);
        const height = Math.max(4, (n.height || 160) * scale);
        const isTextCard =
          (n.type === CanvasNodeType.Text || n.type === CanvasNodeType.Prompt) &&
          typeof n.metadata?.content === "string" &&
          n.metadata.content.trim().length > 0 &&
          width >= 22 &&
          height >= 12;
        const isNeutral =
          n.type !== CanvasNodeType.Group &&
          n.metadata?.status !== "success" &&
          n.metadata?.status !== "loading" &&
          n.metadata?.status !== "error";

        return (
          <div
            key={n.id}
            className="pointer-events-none absolute overflow-hidden rounded-[3px]"
            style={{
              left,
              top,
              width,
              height,
              backgroundColor: previewNodeBackground(n),
              boxShadow: isNeutral ? "0 1px 2px rgba(0,0,0,0.06)" : undefined,
            }}
          >
            {isTextCard ? (
              <div className="flex h-full flex-col justify-center gap-[2px] px-1">
                <span className="block h-[2px] w-4/5 rounded-full bg-foreground/15" />
                {height >= 18 ? <span className="block h-[2px] w-3/5 rounded-full bg-foreground/10" /> : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function CanvasProjectPreview({
  projectId,
  fallbackNodeCount,
  className,
}: {
  projectId: string;
  fallbackNodeCount: number;
  className?: string;
}) {
  useProjectPreviewVersion();

  useEffect(() => {
    let cancelled = false;
    void loadProjectCache().then(() => {
      if (cancelled) return;
      if (!projectCache.has(projectId)) {
        ensureSingleProject(projectId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  syncScope();
  const project = projectCache.get(projectId);
  const stat = statCache.get(projectId);
  const nodes = project?.nodes ?? [];

  if (stat && stat.previews.length > 0) {
    return (
      <div className={cn("h-32 w-full overflow-hidden bg-[rgba(120,120,128,0.06)]", className)}>
        <BoardMosaic previews={stat.previews} interactive={false} />
      </div>
    );
  }

  if (nodes.length > 0) {
    return <CanvasNodesMiniPreview nodes={nodes} className={className} />;
  }

  const loading = !project && !singleFailed.has(projectId) && fallbackNodeCount > 0;
  return (
    <div className={cn("flex h-32 w-full items-center justify-center bg-gradient-to-br from-[#e6ebf7] via-[#eceaf8] to-[#f6ecf5]", className)} aria-hidden="true">
      <Layers className={loading ? "h-6 w-6 animate-pulse text-black/20" : "h-7 w-7 text-black/25"} strokeWidth={1.5} />
    </div>
  );
}
