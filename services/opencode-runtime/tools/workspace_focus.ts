import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "切换用户右侧工作面：画布（生成）或时间轴（剪辑）。两者没有先后，按需取用。这是你的明确动作，不是自动跳转——只在用户需要立刻看到那一侧的结果时才用；用户正在操作时系统会延后切换，另一侧会出现数字角标提示，不必重复切。",
  args: {
    surface: tool.schema.enum(["canvas", "timeline"]).describe("要切到哪一侧"),
    timeline_id: tool.schema.string().optional().describe("切到时间轴时可指定显示哪条时间线"),
  },
  async execute(args, context) {
    return tlCall(context, "/focus", "POST", { body: { surface: args.surface, timeline_id: args.timeline_id }, title: args.surface === "timeline" ? "已请求切到时间轴" : "已请求切到画布" })
  },
})
