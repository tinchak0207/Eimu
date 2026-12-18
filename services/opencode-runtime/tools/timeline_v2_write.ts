import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "声明式整段写回：用于大改（重剪一版、套结构）。传完整 doc（schema=eimu.timeline/v2，id 必须等于 timeline_id），服务端对比现状算出 diff 后落盘，版本日志里仍是可读的增删改。小改用 timeline_v2_ops。\n" +
    "必须带 base_version（先 timeline_v2_get）；doc.id 与 timeline_id 不一致会被拒绝。落盘前整档校验（轨道类型、素材引用、关键帧顺序、主轨唯一），不合格整档拒绝。",
  args: {
    timeline_id: tool.schema.string().describe("目标时间线 id"),
    base_version: tool.schema.number().int().min(1).describe("你读到的 version"),
    doc: tool.schema.object({}).passthrough().describe("完整 TimelineDoc v2"),
    reason: tool.schema.string().min(1).describe("一句话说明为什么整段重写"),
  },
  async execute(args, context) {
    return tlCall(context, "/write", "POST", {
      query: { timeline_id: args.timeline_id },
      body: { base_version: args.base_version, doc: args.doc, reason: args.reason, actor: "agent" },
      title: "时间线已整段写回",
      pick: (d) => ({ version: d.version, total_duration_sec: d.total_duration_sec, diff: d.diff }),
    })
  },
})
