import { tool } from "@opencode-ai/plugin/tool"
import { siteFetch, harnessInternalHeaders, confirmSpend, classifyError } from "../lib/client"
import { ok, fail } from "../lib/library-output"

export default tool({
  description: "管理当前用户生成历史：完整搜索/分页/详情/显式收藏/批量删除/存为资产/媒体分享与撤销/血缘/原参数重跑准备。client_action能切换资料库、打开项目/对话、导出CSV/JSON/ZIP与下载媒体，等待真实前端ACK；unknown不得假称执行成功或换ID重发。rerun_prepare仅读回原配方，不扣费不提交。",
  args: {
    action: tool.schema.enum(["list", "get", "star", "delete", "clear", "save_asset", "share_list", "share_create", "share_update", "share_revoke", "lineage", "rerun_prepare", "task_status", "client_action", "client_status", "client_cancel", "client_resume"]),
    taskId: tool.schema.string().optional().describe("本次重跑登记回执里的完整taskId"),
    id: tool.schema.string().optional(), ids: tool.schema.array(tool.schema.string()).max(200).optional(),
    keyword: tool.schema.string().optional(), modelId: tool.schema.string().optional(), imageSize: tool.schema.string().optional(),
    entryKind: tool.schema.string().optional().describe("交付物种类或workflow，以资料库注册种类为准"),
    starred: tool.schema.boolean().optional(), withImage: tool.schema.boolean().optional(),
    since: tool.schema.number().optional(), until: tool.schema.number().optional(), projectId: tool.schema.string().optional(),
    cursor: tool.schema.string().optional(), pageSize: tool.schema.number().min(1).max(100).optional(), facets: tool.schema.boolean().optional(),
    shareId: tool.schema.string().optional(), hidePrompt: tool.schema.boolean().optional(), resultIndex: tool.schema.number().int().min(0).optional(),
    prompt: tool.schema.string().optional(), depth: tool.schema.number().int().min(1).max(12).optional(),
    operation_id: tool.schema.string().optional().describe("客户端动作的稳定ID，重试复用，不改ID盲重发"),
    client_action: tool.schema.enum(["open_history", "open_assets", "open_conversations", "open_project", "open_conversation", "export_history", "download_history", "rerun_history", "canvas_asset_approve", "canvas_asset_reject", "canvas_asset_replace", "canvas_asset_regenerate", "canvas_shot_approve", "canvas_shot_reject", "canvas_assets_export", "canvas_shots_export", "canvas_mount_sync"]).optional(),
    count: tool.schema.number().int().min(1).max(8).optional(),
    cardId: tool.schema.string().optional(), cardIds: tool.schema.array(tool.schema.string()).optional(),
    referenceIndex: tool.schema.number().int().min(0).optional(), referenceUrl: tool.schema.string().optional(), reason: tool.schema.string().optional(),
    shotId: tool.schema.string().optional(), shotIds: tool.schema.array(tool.schema.string()).optional(),
    locked: tool.schema.array(tool.schema.string()).optional(), unlocked: tool.schema.array(tool.schema.string()).optional(),
    sessionId: tool.schema.string().optional().describe("open_conversation的目标会话ID，非调用者身份"),
    format: tool.schema.enum(["json", "csv", "zip"]).optional(),
  },
  async execute(args, context) {
    try {
      if (["client_status", "client_cancel", "client_resume"].includes(args.action)) {
        if (!args.operation_id) return fail("missing_required_args", "需要原operation_id");
        const response = await fetch(`${process.env.GATEWAY_URL || "http://127.0.0.1:8081"}/internal/library/action`, { method: "POST", headers: harnessInternalHeaders(), body: JSON.stringify({ session_id: context.sessionID, id: args.operation_id, command: args.action.slice(7) }), signal: context.abort });
        const result = await response.json();
        return response.ok ? ok(result) : fail("client_action_control_failed", "动作查询/恢复/取消未成功", result);
      }
      if (args.action === "client_action") {
        if (!args.operation_id || !args.client_action) return fail("missing_required_args", "client_action需要operation_id和client_action");
        const params = Object.fromEntries(["id", "ids", "projectId", "sessionId", "format", "cardId", "cardIds", "referenceIndex", "referenceUrl", "reason", "shotId", "shotIds", "locked", "unlocked"].filter((k) => args[k as keyof typeof args] !== undefined).map((k) => [k, args[k as keyof typeof args]]));
        if (args.client_action === "rerun_history") {
          if (!args.id) return fail("missing_required_args", "重跑需要源历史id");
          const prepared = await siteFetch("/api/biz/library/history", { method: "POST", body: JSON.stringify({ ...args, action: "rerun_prepare", count: args.count ?? 1 }) }, context.sessionID, context.abort);
          const quote = await prepared.json();
          if (!prepared.ok || !quote.success || !Number.isFinite(quote.totalCoins)) return fail("rerun_not_prepared", "未取得可信原配方与当前报价，未提交", quote);
          const confirmationId = `library-rerun-${args.operation_id}`;
          const approved = await confirmSpend({ sessionID: context.sessionID, amount_coins: quote.totalCoins, description: `按历史原配方重跑${quote.count}组，预估${quote.totalCoins}币`, model: quote.plan.modelId, request_id: confirmationId }, context.abort);
          if (!approved) return fail("user_declined", "未获得本次重跑授权，未提交");
          Object.assign(params, { id: args.id, count: quote.count, overrides: Object.fromEntries(["prompt", "modelId", "imageSize"].filter((k) => args[k as keyof typeof args] !== undefined).map((k) => [k, args[k as keyof typeof args]])), approvedPlan: quote.plan, approvedCoins: quote.totalCoins, confirmationId });
        }
        const response = await fetch(`${process.env.GATEWAY_URL || "http://127.0.0.1:8081"}/internal/library/action`, { method: "POST", headers: harnessInternalHeaders(), body: JSON.stringify({ session_id: context.sessionID, id: args.operation_id, action: args.client_action, params }), signal: AbortSignal.any([context.abort, AbortSignal.timeout(30_000)]) });
        const result = await response.json();
        return result.ok ? ok(result) : fail(String(result.status ?? "client_action_unknown"), "客户端未确认完成；保持原操作ID查回执，不盲重发", result);
      }
      const response = await siteFetch("/api/biz/library/history", { method: "POST", body: JSON.stringify(args) }, context.sessionID, context.abort);
      const data = await response.json();
      if (!response.ok) { const err = await classifyError(response, data); return fail(err.code, err.hint); }
      return ok(data);
    } catch (e) { const err = await classifyError(null, e); return fail(err.code, err.hint); }
  },
});
