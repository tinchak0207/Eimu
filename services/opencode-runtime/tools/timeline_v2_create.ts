import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "新建一条空时间线（一条主轨 + 一条音频轨）。返回 timeline_id 与 version=1，之后所有写入都带这两个值。新建后不会抢用户屏幕：要让用户看，另调 workspace_focus。",
  args: {
    title: tool.schema.string().max(80).optional().describe("时间线标题"),
    project_id: tool.schema.string().optional().describe("挂到哪个项目；缺省放「未分类」"),
    aspect: tool.schema.enum(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]).optional().describe("画幅，默认 16:9"),
  },
  async execute(args, context) {
    return tlCall(context, "/create", "POST", {
      body: { title: args.title, project_id: args.project_id, aspect: args.aspect, actor: "agent" },
      title: "已新建时间线",
      pick: (d) => ({ timeline_id: d.id, version: d.version, title: d.title, canvas: d.canvas, tracks: d.tracks }),
    })
  },
})
