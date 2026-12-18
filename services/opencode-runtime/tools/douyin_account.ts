import { tool } from "@opencode-ai/plugin/tool"
import { ok, fail } from "../lib/library-output"
import { growthDesk } from "../lib/growth-desk-client"

export default tool({
  description:
    "抖音运营号只读连接（官方 douyin-open-cli，只对运营号主人开放）。status 查登录；login_begin 返回扫码二维码（把 qrMarkdown 原样放进给用户的回复里，登录约 1 天有效），用户说扫好了再 login_complete。videos 查自己发过的作品，text(videoId) 取作品逐字稿，favorites 查账号收藏（用户在 App 里收藏的参考作品，用来研究同类）。**不能**投稿、搜索、看评论：官方 2026-12-05 起移除了这些命令。播放量等指标只认回执里实际出现的字段，没有就说没有。",
  args: {
    op: tool.schema.enum(["status", "login_begin", "login_complete", "videos", "text", "favorites"]),
    count: tool.schema.number().optional().describe("1–30"),
    videoId: tool.schema.string().optional(),
  },
  async execute(args, context) {
    const { op, ...params } = args
    const out = await growthDesk(context.sessionID, `douyin_${op}`, params, context.abort)
    return out.ok ? ok(out.result as Record<string, unknown>) : fail(out.code, out.error)
  },
})
