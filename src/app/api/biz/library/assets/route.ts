import { NextRequest, NextResponse } from "next/server";
import * as packs from "@/app/api/assets/route";
import * as cards from "@/app/api/character-cards/route";
import * as projectAssets from "@/app/api/project-assets/route";
import * as shares from "@/app/api/project-assets/shares/route";
import * as canvasAssets from "@/app/api/canvas/assets/route";
import { withVerifiedLibraryRequest, type LibraryInvoke } from "@/lib/library/verified-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "sfo1";

const ACTIONS = new Set([
  "pack_list", "pack_get", "pack_upsert", "pack_update", "pack_delete", "pack_active",
  "card_list", "card_get", "card_create", "card_patch", "card_delete",
  "scope_set", "project_tags_set", "project_list", "project_mount", "project_unmount",
  "share_grant", "share_revoke", "canvas_asset_list", "canvas_asset_get", "canvas_asset_upsert", "canvas_asset_update", "canvas_asset_delete",
]);
const fail = (status: number, error: string, code = "invalid_payload") => NextResponse.json({ success: false, error, code }, { status });
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function current(invoke: LibraryInvoke, kind: "pack" | "card" | "canvas", id: unknown): Promise<Record<string, unknown> | Response> {
  if (typeof id !== "string" || !id.trim()) return fail(400, "缺少资产 id");
  const response = await invoke(kind === "pack" ? packs.GET : kind === "card" ? cards.GET : canvasAssets.GET,
    kind === "pack" ? "/api/assets" : kind === "card" ? "/api/character-cards" : "/api/canvas/assets");
  if (!response.ok) return response;
  const data = await response.json();
  const entries: Record<string, unknown>[] = data[kind === "pack" ? "packs" : kind === "card" ? "cards" : "assets"] ?? [];
  return entries.find((entry) => entry.id === id) ?? fail(404, "资产不存在或不属于你", "not_found");
}

export async function POST(req: NextRequest) {
  return withVerifiedLibraryRequest(req, async (invoke) => {
    let body: unknown;
    try { body = await req.json(); } catch { return fail(400, "请求体必须是合法 JSON", "invalid_json"); }
    if (!object(body) || typeof body.action !== "string" || !ACTIONS.has(body.action)) return fail(400, "未知资料库资产操作", "invalid_action");
    const { action } = body;
    const q = typeof body.q === "string" ? body.q : "";
    if (action === "pack_list") return invoke(packs.GET, `/api/assets?q=${encodeURIComponent(q)}`);
    if (action === "card_list") return invoke(cards.GET, "/api/character-cards");
    if (action === "canvas_asset_list") {
      const query = new URLSearchParams({ q });
      if (typeof body.kind === "string") query.set("kind", body.kind);
      return invoke(canvasAssets.GET, `/api/canvas/assets?${query}`);
    }
    if (["pack_get", "card_get", "canvas_asset_get"].includes(action)) {
      const kind = action === "pack_get" ? "pack" : action === "card_get" ? "card" : "canvas";
      const found = await current(invoke, kind, body.id);
      return found instanceof Response ? found : NextResponse.json({ success: true, [kind === "canvas" ? "asset" : kind]: found });
    }
    if (action === "pack_delete" || action === "card_delete" || action === "canvas_asset_delete") {
      return invoke(action === "pack_delete" ? packs.DELETE : action === "card_delete" ? cards.DELETE : canvasAssets.DELETE,
        action === "pack_delete" ? "/api/assets" : action === "card_delete" ? "/api/character-cards" : "/api/canvas/assets",
        { method: "DELETE", body: { ids: body.ids } });
    }
    if (action === "pack_upsert" || action === "canvas_asset_upsert" || action === "card_create") {
      if (!object(body.data)) return fail(400, "缺少 data 对象");
      return invoke(action === "pack_upsert" ? packs.PUT : action === "canvas_asset_upsert" ? canvasAssets.PUT : cards.POST,
        action === "pack_upsert" ? "/api/assets" : action === "canvas_asset_upsert" ? "/api/canvas/assets" : "/api/character-cards",
        { method: action === "card_create" ? "POST" : "PUT", body: body.data });
    }
    if (action === "card_patch") {
      if (!object(body.patch)) return fail(400, "缺少 patch 对象");
      return invoke(cards.PATCH, "/api/character-cards", { method: "PATCH", body: { ...body.patch, id: body.id } });
    }
    if (["pack_update", "pack_active", "canvas_asset_update", "scope_set", "project_tags_set"].includes(action)) {
      const kind = action.startsWith("pack_") ? "pack" : action === "canvas_asset_update" ? "canvas" : body.assetKind;
      if (kind !== "pack" && kind !== "card" && kind !== "canvas") return fail(400, "assetKind 只能是 pack / card / canvas");
      const found = await current(invoke, kind, body.id);
      if (found instanceof Response) return found;
      let patch: Record<string, unknown>;
      if (action === "pack_active") {
        if (typeof body.active !== "boolean") return fail(400, "active 必须是布尔值");
        patch = { active: body.active };
      } else if (action === "scope_set") {
        if (kind === "canvas") return fail(400, "画布素材不支持归属设置");
        if (!object(body.scope)) return fail(400, "缺少 scope 对象");
        patch = { scope: body.scope };
      } else if (action === "project_tags_set") {
        if (!Array.isArray(body.projectIds)) return fail(400, "projectIds 必须是数组");
        patch = { projectIds: body.projectIds };
      } else {
        if (!object(body.patch)) return fail(400, "缺少 patch 对象");
        patch = body.patch;
      }
      const written = await invoke(kind === "pack" ? packs.PUT : kind === "card" ? cards.PATCH : canvasAssets.PUT,
        kind === "pack" ? "/api/assets" : kind === "card" ? "/api/character-cards" : "/api/canvas/assets",
        { method: kind === "card" ? "PATCH" : "PUT", body: { ...found, ...patch, id: found.id } });
      if (action !== "scope_set" || !written.ok) return written;
      const result = await written.json();
      const saved = result[kind === "pack" ? "pack" : "card"];
      if (!object(saved)) return fail(502, "原资产接口未返回实际归属，不能确认设置完成", "scope_result_unknown");
      const requested = body.scope as Record<string, unknown>;
      const effectiveScope = object(saved.scope) ? saved.scope : { owner: "personal" };
      const scopeApplied = requested.owner === effectiveScope.owner
        && (requested.owner !== "project" || requested.projectId === effectiveScope.projectId)
        && (requested.owner !== "team" || !requested.teamId || requested.teamId === effectiveScope.teamId);
      const teamRequested = requested.owner === "team";
      return NextResponse.json({ ...result, requestedScope: requested, effectiveScope, scopeApplied,
        ...(teamRequested ? { teamMembershipVerified: kind === "pack" && effectiveScope.owner === "team",
          warning: !scopeApplied ? "原资产接口未确认该团队归属，已按实际归属保存；未完成团队共享"
            : kind === "card" ? "原卡接口仅保存归属字段，未验证团队成员或跨成员可见性；不能据此称已共享" : "归属已由原接口确认；跨成员可见性须另行核实" } : {}),
      }, { status: written.status });
    }
    if (action === "project_list") {
      const query = new URLSearchParams({ projectId: typeof body.projectId === "string" ? body.projectId : "", q });
      if (typeof body.kind === "string") query.set("kind", body.kind);
      if (body.mountedOnly === true) query.set("mounted", "1");
      return invoke(projectAssets.GET, `/api/project-assets?${query}`);
    }
    const payload = { projectId: body.projectId, assetKind: body.assetKind, assetId: body.assetId,
      fromProjectId: body.fromProjectId, toProjectId: body.toProjectId, id: body.id };
    if (action === "project_mount" || action === "project_unmount") return invoke(action === "project_mount" ? projectAssets.POST : projectAssets.DELETE,
      "/api/project-assets", { method: action === "project_mount" ? "POST" : "DELETE", body: payload });
    return invoke(action === "share_grant" ? shares.POST : shares.DELETE, "/api/project-assets/shares",
      { method: action === "share_grant" ? "POST" : "DELETE", body: payload });
  });
}
