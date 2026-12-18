import { tool } from "@opencode-ai/plugin/tool"
import { ok, fail } from "../lib/library-output"
import { growthDesk } from "../lib/growth-desk-client"

export default tool({
  description:
    "运营编辑部后台（按当前账号隔离）。queue_add 把审过的成片写进投稿队列：scores 五项各 0–10（standalone 独立观赏价值 / opening 开场 / emotion 情感与叙事 / craft 视听完成度 / originality 原创辨识度），总分由后台按 30/25/20/15/10 加权，75 以上优先投稿、60–74 建议二次剪辑、60 以下自动淘汰；evidence 写实际看过的时间段与所见；同一成片自动去重。queue_list/queue_package/queue_drop/queue_published 管队列；note_add/note_list 是长期运营记忆（kind 如 positioning/audience/lesson/idea/result）；brief_schedule(time=HH:MM 北京时间)/brief_status/brief_cancel 管每晚简报。这里没有发布动作：投稿包由账号主人在抖音 App 手动发。",
  args: {
    op: tool.schema.enum(["queue_add", "queue_list", "queue_package", "queue_drop", "queue_published", "note_add", "note_list", "brief_schedule", "brief_status", "brief_cancel"]),
    id: tool.schema.string().optional().describe("队列条目 id（pub_…）"),
    videoUrl: tool.schema.string().optional(),
    coverUrl: tool.schema.string().optional(),
    title: tool.schema.string().optional(),
    caption: tool.schema.string().optional(),
    hashtags: tool.schema.array(tool.schema.string()).optional(),
    track: tool.schema.enum(["audience", "portfolio"]).optional().describe("audience=面向观众的内容；portfolio=商业作品集（面向潜在客户）"),
    scores: tool.schema.record(tool.schema.string(), tool.schema.number()).optional(),
    reason: tool.schema.string().optional().describe("入选或淘汰理由"),
    evidence: tool.schema.array(tool.schema.string()).optional(),
    rescore: tool.schema.boolean().optional().describe("二次剪辑或重审后覆盖旧评分"),
    status: tool.schema.enum(["candidate", "dropped", "published"]).optional(),
    publishedItemId: tool.schema.string().optional().describe("douyin_account videos 里读到的真实作品号"),
    kind: tool.schema.string().optional(),
    text: tool.schema.string().optional(),
    time: tool.schema.string().optional(),
  },
  async execute(args, context) {
    const { op, ...params } = args
    const out = await growthDesk(context.sessionID, op, params, context.abort)
    return out.ok ? ok(out.result as Record<string, unknown>) : fail(out.code, out.error)
  },
})
