import { tool } from "@opencode-ai/plugin/tool";
import { siteFetch, classifyError } from "../lib/client";
import { ok, fail } from "../lib/library-output";

export default tool({
  description: "管理当前账号全部作品项目：list/read/review、select_version（采用成果版本，含回旧版）、select_candidate、import_script、fork、share/read_share/revoke_share、masters、update_project、delete。先 list/read/review 拿真实 ID。采用只改一镜，保留其余镜头、音轨及输入/机位指纹；不能用 workflow_rollback 替代。review 的 stale 是旧稿，不是当前交付；masters.known=false 是未知。分享为发布时的不可变公开快照；fork 保留采用稿与音轨但生成独立项目。公开分享及删除必须属于用户授权范围。导入不生成、不扣费，sampleDraft 不是已试拍。",
  args: {
    action: tool.schema.enum(["list", "read", "review", "select_version", "select_candidate", "import_script", "fork", "share", "read_share", "revoke_share", "masters", "update_project", "delete", "creative_list", "creative_create", "creative_update", "creative_delete", "chat_assign", "chat_unassign"]),
    projectId: tool.schema.string().optional(),
    teamId: tool.schema.string().optional(),
    nodeId: tool.schema.string().optional(),
    version: tool.schema.string().optional().describe("review 返回的 taskVersions 成果版标识，不是 workflow 数字版号"),
    candidateId: tool.schema.string().optional(),
    shareId: tool.schema.string().optional(),
    script: tool.schema.string().optional(),
    title: tool.schema.string().optional(),
    archived: tool.schema.boolean().optional().describe("creative_update 归档或解除归档"),
    sessionId: tool.schema.string().optional().describe("chat_unassign 要解除归属的真实会话ID"),
    chat: tool.schema.object({ sessionId: tool.schema.string(), title: tool.schema.string().optional(), titleSource: tool.schema.enum(["default", "first_input", "generated", "custom"]).optional(), canvasIds: tool.schema.array(tool.schema.string()).optional(), primaryCanvasId: tool.schema.string().optional(), archived: tool.schema.boolean().optional() }).optional().describe("chat_assign：创作项目中的会话归属与画布清单；未提供字段保持现值。创作项目ID(prj_)与作品画布ID不能混用"),
    references: tool.schema.array(tool.schema.object({ url: tool.schema.string(), name: tool.schema.string().optional(), role: tool.schema.enum(["character", "composition", "style"]).optional() })).optional(),
    patch: tool.schema.record(tool.schema.string(), tool.schema.unknown()).optional().describe("仅项目字段：title/projectType/currentStep/episodes/styleId/scriptType/narrationVoice/cardIds/backgroundMode/viewport/budget/scope/teamId；先读取，未提供字段保留"),
    ids: tool.schema.array(tool.schema.string()).optional().describe("delete 可批量指定项目"),
  },
  async execute(args, context) {
    try {
      const response = await siteFetch("/api/biz/library/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) }, context.sessionID, context.abort);
      const body = await response.json().catch(() => null);
      if (!response.ok) { const error = await classifyError(response, body); return fail(error.code, error.hint, { response: body }); }
      if (body === null) return fail("invalid_response", "未收到有效回执，操作结果未知；先查询核对，勿盲目重复提交");
      return ok(body);
    } catch (error) { const classified = await classifyError(null, error); return fail(classified.code, classified.hint, { outcome: "unknown", note: "写操作可能已提交，请先读回核对，不要盲目重试" }); }
  },
});
