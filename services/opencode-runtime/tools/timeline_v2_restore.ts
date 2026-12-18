import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "回退到某个历史版本。回退不是删除历史：会生成一个新的「回滚版本」，版本链 append-only。先用 timeline_v2_history 查可用版本号（被保留策略清理的版本回退不了）。",
  args: {
    timeline_id: tool.schema.string().describe("时间线 id"),
    version: tool.schema.number().int().min(1).describe("要回到的历史版本号"),
    base_version: tool.schema.number().int().min(1).describe("当前最新版本号（先 timeline_v2_get）"),
  },
  async execute(args, context) {
    return tlCall(context, "/restore", "POST", {
      query: { timeline_id: args.timeline_id },
      body: { version: args.version, base_version: args.base_version, actor: "agent" },
      title: "已回退",
      pick: (d) => ({ version: d.version, restored_from: d.restored_from, diff: d.diff }),
    })
  },
})
