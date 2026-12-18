import { tool } from "@opencode-ai/plugin/tool"
import { classifyError, siteFetch } from "../lib/client"
import { ok, fail } from "../lib/library-output"

const actions = [
  "pack_list", "pack_get", "pack_upsert", "pack_update", "pack_delete", "pack_active",
  "card_list", "card_get", "card_create", "card_patch", "card_delete",
  "scope_set", "project_tags_set", "project_list", "project_mount", "project_unmount",
  "share_grant", "share_revoke", "canvas_asset_list", "canvas_asset_get", "canvas_asset_upsert", "canvas_asset_update", "canvas_asset_delete",
] as const

const record = tool.schema.object({
  id: tool.schema.string().optional(),
  title: tool.schema.string().optional(),
  name: tool.schema.string().optional(),
  kind: tool.schema.string().optional(),
  content: tool.schema.string().optional(),
  imageUrl: tool.schema.string().optional(),
  prompt: tool.schema.string().optional(),
  negativePrompt: tool.schema.string().optional(),
  digest: tool.schema.string().optional(),
  note: tool.schema.string().optional(),
  active: tool.schema.boolean().optional(),
  tags: tool.schema.array(tool.schema.string()).optional(),
  projectIds: tool.schema.array(tool.schema.string()).optional(),
  references: tool.schema.array(tool.schema.object({
    url: tool.schema.string(), role: tool.schema.string().optional(), name: tool.schema.string().optional(),
  }).passthrough()).optional(),
  items: tool.schema.array(tool.schema.object({
    kind: tool.schema.string(), title: tool.schema.string(), content: tool.schema.string().optional(),
    imageUrl: tool.schema.string().optional(), mediaUrl: tool.schema.string().optional(),
  }).passthrough()).optional(),
  loraIds: tool.schema.array(tool.schema.string()).optional(),
  scope: tool.schema.object({ owner: tool.schema.enum(["personal", "project", "team"]), projectId: tool.schema.string().optional(), teamId: tool.schema.string().optional() }).optional(),
  approval: tool.schema.object({ status: tool.schema.enum(["pending", "approved", "rejected"]), reason: tool.schema.string().optional(), decidedAt: tool.schema.string().optional() }).optional(),
}).passthrough()

export default tool({
  description: "管理当前用户资料库的资产包、完整角色/场景/道具/风格/音频卡、画布素材、归属、项目标签、项目挂用和显式分享。pack_active 才会持久化使用此包；pack_update/card_patch 仅修改指定字段。批准/退回卡用 card_patch.patch.approval；替换参考用 card_patch.patch.references，先 card_get 保留其余参考。所有操作复用站点现役业务权限；不提供跨用户权限、任意HTTP或生成。删除必须来自用户明确指令。",
  args: {
    action: tool.schema.enum(actions),
    id: tool.schema.string().optional().describe("现有包/卡/素材ID；share_revoke 时为分享ID"),
    ids: tool.schema.array(tool.schema.string()).optional().describe("pack_delete/card_delete/canvas_asset_delete 的 ID 列表"),
    q: tool.schema.string().optional().describe("列表搜索词"),
    data: record.optional().describe("创建/整包保存对象。先读取现有数据；新建卡不必给id。其他模型字段如disguises按原契约原样传入。"),
    patch: record.optional().describe("局部变更：未给字段保持不动；id固定由顶层id确定。"),
    active: tool.schema.boolean().optional().describe("pack_active 必填；true设为唯一活动包，false取消此包活动状态"),
    assetKind: tool.schema.enum(["pack", "card", "canvas"]).optional(),
    scope: tool.schema.object({ owner: tool.schema.enum(["personal", "project", "team"]), projectId: tool.schema.string().optional(), teamId: tool.schema.string().optional() }).optional(),
    projectIds: tool.schema.array(tool.schema.string()).optional().describe("project_tags_set 完整项目标签，[]明确清空"),
    projectId: tool.schema.string().optional(),
    assetId: tool.schema.string().optional().describe("挂用/解除/分享的来源资产ID"),
    kind: tool.schema.string().optional().describe("project_list:pack/card/all；canvas_asset_list:text/image"),
    mountedOnly: tool.schema.boolean().optional(),
    fromProjectId: tool.schema.string().optional(),
    toProjectId: tool.schema.string().optional(),
  },
  async execute(args, context) {
    try {
      const response = await siteFetch("/api/biz/library/assets", { method: "POST", body: JSON.stringify(args) }, context.sessionID, context.abort)
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        const error = await classifyError(response, body)
        return fail(error.code, typeof body?.error === "string" ? body.error : error.hint, { title: "资料库资产操作失败" })
      }
      if (!body || typeof body !== "object") return fail("invalid_response", "站点未返回有效资产回执，请读取核对后再报告完成。")
      return ok({ title: "资料库资产操作回执", action: args.action, result: body })
    } catch (error) {
      const failure = await classifyError(null, error)
      return fail(failure.code, failure.hint, { title: "资料库资产操作结果未知，请读取核对后再重试" })
    }
  },
})
