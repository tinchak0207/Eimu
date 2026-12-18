import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "读取一条时间线的完整 DSL（画幅、素材表、轨道与片段、关键帧、标记、版本号）。任何修改前必须先读；写入时 base_version 用这里的 version。\n" +
    "返回里还有两块「人的视线」：ui.looking_at 是用户说「这段／这里／这个」时指的对象（优先级：选中片段 → 框选区间 → 播放头所在主轨片段，by 字段告诉你按哪条规则解析的——回复时用人话复述你理解的对象，例如「你说的是第 3 段，海边那个镜头」）；human_changes_since_last_read 是你上次读取之后人手动改了什么（不许盖掉）。\n" +
    "片段上的 unsupported 数组＝本机预览当前不能渲染的效果，如实告知用户，不要假装生效。",
  args: {
    timeline_id: tool.schema.string().describe("tl_ 开头的时间线 id，来自 timeline_v2_list / timeline_v2_create"),
    version: tool.schema.number().int().min(1).optional().describe("读历史版本（只读）；缺省读最新"),
  },
  async execute(args, context) {
    return tlCall(context, "/get", "GET", { query: { timeline_id: args.timeline_id, version: args.version, agent: args.version ? undefined : 1 }, title: "时间线状态" })
  },
})
