import type { Metadata } from "next";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import {
  Activity,
  AlertTriangle,
  CircleDollarSign,
  Coins,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { InlineCode, KeyCard, SectionTitle, Specular, Step } from "../DocsShell";

const SITE_URL = getSiteUrlFromEnv();

export const metadata: Metadata = {
  title: "充值与计费 | 文档中心",
  alternates: { canonical: `${SITE_URL}/docs/billing` },
  openGraph: {
    title: "充值与计费 | 文档中心",
    description: "充值与计费 | 文档中心",
    url: "/docs/billing",
  },
};

// ---- 充值方案（现场逐字：首充专享 + /pricing 四档常规方案）----

const FIRST_CHARGE_PLAN = {
  name: "首充专享 · 限一次",
  price: "¥7 · 300 金币",
  note: "约 4 倍划算，仅限从未充值过的新账号一次",
};

const PLAN_ROWS: Array<{ name: string; price: string; coins: string }> = [
  { name: "梦芽 · 轻度尝鲜包", price: "¥9.9", coins: "100 金币" },
  { name: "梦影 · 主力月度会员", price: "¥29.9", coins: "500 金币" },
  { name: "梦虹 · 季度高频创作包", price: "¥69", coins: "1500 金币" },
  { name: "自定义 · 自由额度", price: "2,000～100 万金币滑杆", coins: "按 0.045 元/金币计价" },
];

export default function DocsBillingPage() {
  return (
    <div className="flex flex-col gap-6">
      <a
        href="/docs"
        className="text-ios-footnote text-[rgba(0,0,0,0.48)] lg-transition hover:text-ios-blue"
      >
        ← 文档中心
      </a>

      {/* ================= 充值与计费 ================= */}
      <section id="billing" className="scroll-mt-28">
        <SectionTitle icon={CircleDollarSign}>充值与计费</SectionTitle>
        <div className="mt-4 flex items-center gap-2">
          <Wallet className="h-4 w-4 shrink-0 text-ios-blue" />
          <p className="text-ios-callout font-semibold text-[rgba(0,0,0,0.85)]">充值三步</p>
        </div>
        <div className="mt-3 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="入口就在顶栏"
              note={
                <>
                  余额胶囊实时显示金币余额，点「＋」就有两项：
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「充值」</strong>
                  进入方案页（<InlineCode>/pricing</InlineCode>），
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">「每日签到」</strong>
                  就地领币——签过之后显示「已签到 · 明日再来」。
                </>
              }
            />
            <Step
              n="2"
              title="首充专享与四档常规方案，微信/支付宝"
              note={
                <>
                  新账号首次充值可选「首充专享」（¥7 · 300 金币，约 4 倍划算，仅限从未充值过的新账号一次）；常规充值提供四档方案，支付方式支持「微信支付」「支付宝支付」：点「立即支付 ¥X」会新开窗口收银台，完成后回到本页点「已完成支付，刷新余额」。
                </>
              }
            />
            <div className="space-y-3 px-5 pb-5 sm:px-7 sm:pb-7">
              <div className="rounded-ios-2xl border border-[rgba(0,122,255,0.22)] bg-[rgba(0,122,255,0.09)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-ios-footnote font-semibold text-[rgba(0,0,0,0.85)]">
                    {FIRST_CHARGE_PLAN.name}
                  </p>
                  <span className="text-ios-caption1 font-semibold text-ios-blue">
                    {FIRST_CHARGE_PLAN.price}
                  </span>
                </div>
                <p className="mt-1 text-ios-caption1 leading-relaxed text-[rgba(0,0,0,0.58)]">
                  {FIRST_CHARGE_PLAN.note}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {PLAN_ROWS.map((plan) => (
                  <div key={plan.name} className="rounded-ios-2xl bg-[rgba(0,122,255,0.06)] p-4">
                    <p className="text-ios-footnote font-semibold text-[rgba(0,0,0,0.85)]">{plan.name}</p>
                    <p className="mt-1 text-ios-caption1 font-semibold text-ios-blue">{plan.price}</p>
                    <p className="mt-1 text-ios-caption1 leading-relaxed text-[rgba(0,0,0,0.52)]">{plan.coins}</p>
                  </div>
                ))}
              </div>
            </div>
            <Step
              n="3"
              title="到账、兑换码与邀请奖励"
              note={
                <>
                  正常即时到账；有兑换码在 <InlineCode>/pricing</InlineCode> 输入，「金币会立即到账」；若有延迟联系客服，通常 5 分钟内解决。邀请奖励：好友经你的邀请链接或分享作品链接注册、并
                  <strong className="font-semibold text-[rgba(0,0,0,0.72)]">出了第一张图</strong>
                  后，双方自动到账（邀请人得 10 张标准图等价金币、被邀请人得 5 张，每人上限 30 次；以金币发放、不能提现）。
                </>
              }
            />
          </div>
        </div>
        <p className="mt-4 text-ios-footnote font-semibold text-[rgba(0,0,0,0.72)]">钱进来了，怎么花得放心：</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <KeyCard icon={Coins} title="一本账，跨模型可比价">
            所有模型用统一币制计价，不同模型之间可以直接比价。单价看定价页{" "}
            <a href="/pricing" className="font-semibold text-ios-blue lg-transition hover:underline">
              /pricing
            </a>
            ，每一单的结算在历史里可查。
          </KeyCard>
          <KeyCard icon={ShieldCheck} title="失败自动退回">
            预扣 → 成功结算 → 失败退款是同一本账：开工前先把钱扣住，成功才结算，
            <strong className="font-semibold text-[rgba(0,0,0,0.72)]">失败自动退回</strong>
            ，不会白花钱、不重复扣费。
          </KeyCard>
          <KeyCard icon={AlertTriangle} title="不会静默扣到负">
            余额不足时会直接拒绝并提示，绝不会静默扣成负数。至于它什么时候开口问你钱，由
            <a
              href="/docs/assistant"
              className="font-semibold text-ios-blue lg-transition hover:underline"
            >
              互动模式
            </a>
            决定：协作逐项问、自动不再问。
          </KeyCard>
        </div>
      </section>

      {/* ================= 团队管理与额度分配 ================= */}
      <section id="team" className="scroll-mt-28">
        <SectionTitle icon={Users}>团队管理与额度分配（/settings/team）</SectionTitle>
        <p className="mt-3 max-w-2xl text-ios-footnote leading-relaxed text-[rgba(0,0,0,0.58)]">
          多人协作共用主体额度，入口在顶栏钥匙图标 → 团队管理（仅桌面端可见），也可直接访问{" "}
          <InlineCode>/settings/team</InlineCode>。
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <KeyCard icon={Users} title="三级权限与加入审批">
            支持 <strong className="font-semibold text-[rgba(0,0,0,0.72)]">Owner / Admin / Member</strong>{" "}
            三级权限划分：管理员可审批成员加入申请、调整成员角色；解散团队设有冷静期保护，避免误操作造成成员额度突然中断。
          </KeyCard>
          <KeyCard icon={Coins} title="额度分配与原子回滚">
            管理员可为每位成员分配每日或固定金币上限；从主账划拨额度全程原子记账，失败自动回滚，账本清晰可追溯。
          </KeyCard>
        </div>
      </section>

      {/* ================= 长排队换道、降档退差与故障排查 ================= */}
      <section id="protection" className="scroll-mt-28">
        <SectionTitle icon={Activity}>长排队换道、降档退差与故障排查</SectionTitle>
        <div className="mt-4 lg-card overflow-hidden rounded-ios-3xl sm:rounded-ios-4xl">
          <Specular />
          <div className="divide-y divide-[rgba(0,0,0,0.06)]">
            <Step
              n="1"
              title="降档退差与排队保护"
              note={
                <>
                  当 2K 任务在上游隐式降档为 768P 交付时，系统按实际交付档位重新结算并自动退还差价；主通道排队超过 5 分钟自动切换至同价健康通道；任务失败则自动进入退款重试队列，确保不丢单、不多扣。
                </>
              }
            />
            <Step
              n="2"
              title="服务状态查询与请求溯源"
              note={
                <>
                  访问{" "}
                  <a href="/status" className="font-semibold text-ios-blue lg-transition hover:underline">
                    /status
                  </a>{" "}
                  可实时查看各生成链路健康度，并凭请求 ID 查询订单状态与 <InlineCode>trace_id</InlineCode>；后端同时提供脱敏自助诊断接口{" "}
                  <InlineCode>GET /api/task-diagnostic/[id]</InlineCode>（返回结局状态、账务去向与可读工单摘要）。
                </>
              }
            />
            <Step
              n="3"
              title="项目级停排队退款"
              note={
                <>
                  批量出图或长队列想中途止损，可调用{" "}
                  <InlineCode>POST /api/task-cancel-queued</InlineCode>
                  ：仅停止尚未提交给上游的排队任务并按原路径退回预扣金币，已经在跑的任务保持继续，避免白白浪费上游费用。
                </>
              }
            />
          </div>
        </div>
      </section>
    </div>
  );
}
