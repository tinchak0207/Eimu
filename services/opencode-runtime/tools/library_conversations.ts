import { tool } from "@opencode-ai/plugin/tool";
import { siteFetch, classifyError } from "../lib/client";
import { ok, fail } from "../lib/library-output";

export default tool({
  description: "管理当前已验证账号的对话历史：list 列目录、get 读取消息、transcript 读取转录、create 建新会话、fork 从既有会话分叉、delete 删除指定会话。fork 的 upToMessageId 是排他边界，只复制该消息之前的内容；省略则复制全场，原会话保留。sessionId 和消息 id 必须来自真实目录与消息，网关验证归属。新建和分叉不发送消息、不生成媒体。打开或继续旧对话需使用资料库导航动作，不得伪造消息或声称已打开。删除必须在用户授权范围内。",
  args: {
    action: tool.schema.enum(["list", "get", "transcript", "create", "fork", "delete"]),
    sessionId: tool.schema.string().optional(),
    upToMessageId: tool.schema.string().regex(/^msg_[A-Za-z0-9]{8,64}$/).optional(),
    temporary: tool.schema.boolean().optional(),
    limit: tool.schema.number().int().min(1).max(1000).optional(),
  },
  async execute(args, context) {
    try {
      const response = await siteFetch("/api/biz/library/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) }, context.sessionID, context.abort);
      const body = await response.json().catch(() => null);
      if (!response.ok) { const error = await classifyError(response, body); return fail(error.code, error.hint, { response: body }); }
      if (body === null) return fail("invalid_response", "未收到有效回执，结果未知；先查对话目录，不要盲目重建");
      return ok(body);
    } catch (error) { const classified = await classifyError(null, error); return fail(classified.code, classified.hint, { outcome: "unknown", note: "创建、分叉或删除可能已经提交，先读回核对" }); }
  },
});
