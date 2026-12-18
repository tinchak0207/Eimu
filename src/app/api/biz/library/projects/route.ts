import { NextRequest, NextResponse } from "next/server";
import { withVerifiedLibraryRequest } from "@/lib/library/verified-request";
import { GET as listProjects, PUT as saveProject, DELETE as deleteProjects } from "@/app/api/canvas/projects/route";
import { GET as reviewProject, POST as adoptVersion } from "@/app/api/canvas/projects/review/route";
import { POST as importScript } from "@/app/api/canvas/projects/import-script/route";
import { POST as forkProject } from "@/app/api/canvas/projects/fork/route";
import { GET as readShare, POST as publishShare, DELETE as revokeShare } from "@/app/api/canvas/projects/share/route";
import { GET as readMasters } from "@/app/api/canvas/masters/route";
import * as creativeProjects from "@/app/api/projects/route";
import * as projectChats from "@/app/api/projects/chats/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string) => NextResponse.json({ success: false, error: message, code: "invalid_payload" }, { status: 400 });
const string = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** Reuse the same authenticated routes as the library UI; never rewrite task versions or share snapshots here. */
export async function POST(req: NextRequest) {
  return withVerifiedLibraryRequest(req, async (invoke) => {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return fail("请求体必须是合法 JSON"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail("请求体必须是对象");
    const action = string(body.action);
    const projectId = string(body.projectId);
    const shareId = string(body.shareId);
    const projectQuery = `projectId=${encodeURIComponent(projectId)}`;
    switch (action) {
      case "creative_list": return invoke(creativeProjects.GET, "/api/projects");
      case "creative_create": return invoke(creativeProjects.POST, "/api/projects", { method: "POST", body: { title: body.title } });
      case "creative_update":
        if (!projectId) return fail("缺少创作项目 projectId");
        return invoke(creativeProjects.PATCH, "/api/projects", { method: "PATCH", body: { id: projectId, title: body.title, archived: body.archived } });
      case "creative_delete":
        return invoke(creativeProjects.DELETE, "/api/projects", { method: "DELETE", body: { ids: body.ids ?? (projectId ? [projectId] : []) } });
      case "chat_assign":
        if (!projectId) return fail("缺少创作项目 projectId");
        return invoke(projectChats.PUT, "/api/projects/chats", { method: "PUT", body: { projectId, chat: body.chat } });
      case "chat_unassign":
        if (!projectId) return fail("缺少创作项目 projectId");
        return invoke(projectChats.DELETE, "/api/projects/chats", { method: "DELETE", body: { projectId, sessionId: body.sessionId } });
      case "list": {
        const params = new URLSearchParams({ view: "summary" });
        if (string(body.teamId)) params.set("teamId", string(body.teamId));
        return invoke(listProjects, `/api/canvas/projects?${params}`);
      }
      case "read": {
        if (!projectId) return fail("缺少 projectId");
        const params = new URLSearchParams({ id: projectId });
        if (string(body.teamId)) params.set("teamId", string(body.teamId));
        return invoke(listProjects, `/api/canvas/projects?${params}`);
      }
      case "review":
        if (!projectId) return fail("缺少 projectId");
        return invoke(reviewProject, `/api/canvas/projects/review?${projectQuery}`);
      case "select_version":
      case "select_candidate": {
        const nodeId = string(body.nodeId);
        const pick = action === "select_version" ? { version: string(body.version) } : { candidateId: string(body.candidateId) };
        if (!projectId || !nodeId || !Object.values(pick)[0]) return fail("缺少 projectId、nodeId 或版本标识");
        return invoke(adoptVersion, "/api/canvas/projects/review", { method: "POST", body: { projectId, nodeId, ...pick } });
      }
      case "import_script":
        return invoke(importScript, "/api/canvas/projects/import-script", { method: "POST", body: { script: body.script, title: body.title, references: body.references } });
      case "fork":
        if (!projectId && !shareId) return fail("缺少 projectId 或 shareId");
        if (projectId && shareId) return fail("projectId 和 shareId 只选一个来源");
        return invoke(forkProject, "/api/canvas/projects/fork", { method: "POST", body: { projectId, shareId, title: body.title } });
      case "share":
        if (!projectId) return fail("缺少 projectId");
        return invoke(publishShare, "/api/canvas/projects/share", { method: "POST", body: { projectId } });
      case "read_share":
      case "revoke_share":
        if (!shareId) return fail("缺少 shareId");
        return invoke(action === "read_share" ? readShare : revokeShare, `/api/canvas/projects/share?shareId=${encodeURIComponent(shareId)}`, { method: action === "read_share" ? "GET" : "DELETE" });
      case "masters":
        if (!projectId) return fail("缺少 projectId");
        return invoke(readMasters, `/api/canvas/masters?${projectQuery}`);
      case "update_project": {
        if (!projectId || !body.patch || typeof body.patch !== "object" || Array.isArray(body.patch)) return fail("缺少 projectId 或 patch");
        const patch = body.patch as Record<string, unknown>;
        const allowed = new Set(["title", "projectType", "currentStep", "episodes", "styleId", "scriptType", "narrationVoice", "cardIds", "backgroundMode", "viewport", "budget", "scope", "teamId"]);
        if (Object.keys(patch).some((key) => !allowed.has(key))) return fail("patch 包含不支持的字段；镜头版本请使用 select_version/select_candidate");
        const params = new URLSearchParams({ id: projectId });
        if (string(body.teamId)) params.set("teamId", string(body.teamId));
        const current = await invoke(listProjects, `/api/canvas/projects?${params}`);
        if (!current.ok) return current;
        const data = await current.json();
        if (!data.project) return fail("没有读到项目，未执行修改");
        return invoke(saveProject, "/api/canvas/projects", { method: "PUT", body: { ...data.project, ...patch, id: projectId, updatedAt: new Date().toISOString() } });
      }
      case "delete": {
        const ids = Array.isArray(body.ids) ? body.ids : projectId ? [projectId] : [];
        if (!ids.length || ids.some((id) => typeof id !== "string" || !id.trim())) return fail("缺少有效项目 ids");
        return invoke(deleteProjects, "/api/canvas/projects", { method: "DELETE", body: { ids, teamId: body.teamId } });
      }
      default: return fail("不支持的作品管理 action");
    }
  });
}
