import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "列出时间轴工作面里的时间线（id、标题、时长、片段数、版本）。一个项目可以有多条时间线。派工、指明对象、确认 timeline_id 前先调；timeline_id 不许凭记忆或自己编。",
  args: {
    project_id: tool.schema.string().optional().describe("只列某个项目下的时间线；缺省列全部"),
  },
  async execute(args, context) {
    return tlCall(context, "", "GET", { query: { project_id: args.project_id }, title: "时间线列表" })
  },
})
