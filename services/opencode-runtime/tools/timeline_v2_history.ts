import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "时间线版本链与决策日志（谁改的 agent/human、为什么、影响了哪些片段）。保留策略：最近 20 版 + 每 10 版里程碑。要对比两版用 diff（传 a、b），要回退先看这里再 timeline_v2_restore。",
  args: {
    timeline_id: tool.schema.string().describe("时间线 id"),
    a: tool.schema.number().int().min(1).optional().describe("对比：较早版本号（与 b 同传则返回 diff）"),
    b: tool.schema.number().int().min(1).optional().describe("对比：较晚版本号"),
  },
  async execute(args, context) {
    if (args.a !== undefined && args.b !== undefined) {
      return tlCall(context, "/diff", "GET", { query: { timeline_id: args.timeline_id, a: args.a, b: args.b }, title: "版本对比" })
    }
    return tlCall(context, "/history", "GET", { query: { timeline_id: args.timeline_id }, title: "版本历史" })
  },
})
