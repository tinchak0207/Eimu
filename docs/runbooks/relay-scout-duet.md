# 交接给 Claude Duet：全网低价中转站扫描

> 文中命令已在 Linux + Node 22 上按原样实测过（2026-12-12）。
>
> 用法：把本文件整份发给 Duet，并附上 4 个附件：`scout-relays.ts`、`relay-scout-tier.awk`、`sites.json`（已知站库）、本文件。Duet 从这里读起就能接手，不需要翻聊天记录。

---

## 1. 我们在找什么

**目标**：在分散的 API 中转站（new-api / one-api 系，例如 v6k.top）里，找到下面这些模型的**最低价**，并尽可能高频地发现新开张、正在运作的站。

| 目标模型 | 计价单位 | 当前已知最低（未下单核实） | 备注 |
|---|---|---|---|
| Seedance 2.5（视频） | ¥/秒 | **senjix.cloud** `seedance-2.5-flash-official` 720p **¥0.14/s** | 读自其 /api/pricing：`tier("720p", seconds*0.14 + reference_seconds*0.14)`，分组「视频生成」倍率 1，人民币计价，开放注册。其次 9yapi.shop ¥0.17（480p）、xqapi.io ¥0.17（480p）、v6k ¥0.18（480p）/¥0.25（720p）、lsapi.cloud ¥0.20 |
| GPT Image 2 / 2.5 / 2.6 | ¥/张 | **gcmod.online** vip 分组（×0.5）**¥0.005/张** | aigc6.xyz ¥0.0038、zhimakami.xyz ¥0.0010 这两条**币种存疑**（站点显示 USD，可能实际要 ×7.2），不算数 |
| Gemini 4（及其他 Gemini） | ¥/次 或 ¥/M token | 按次：**507643.xyz** `gemini-2.5-flash` ¥0.0073/次（不是 Gemini 4）；Gemini 4 按量：¥0.237/M 输入（hydrogen 系克隆站） | 用户说见过 ¥0.008/次（≈¥0.1/M）的站，**域名还没找到** |
| DeepSeek V4.1 Flash 1017 | ¥/M 输入 | **yacode.xyz** `deepseek-v4-flash` ¥0.0042/M（输出 ¥0.01，但标「已弃用」，没标 1017）；明确带 1017 的：sxhh.online ¥0.10、naa.to `-1017-official` ¥0.09 | subgateway.com ¥0.03 未核 |

**值得打扰用户的唯一情况**：某目标模型出现**严格低于上表**的价格，且币种可信；或者扫描流程坏了。其他一律不报。

## 2. 中转站长什么样、怎么判真

new-api / one-api 系站点都公开两个只读接口（不用登录）：

- `GET https://<域名>/api/status` → `data.system_name`、`version`、`price`（充值汇率：¥/USD）、`usd_exchange_rate`、`quota_display_type`（`USD`/`CNY`/`TOKENS`/`CUSTOM`）、`register_enabled`。
- `GET https://<域名>/api/pricing` → `data[]`：每个模型的 `model_ratio`、`completion_ratio`、`model_price`、`quota_type`（1=按次）、`enable_groups`；外层 `group_ratio`（分组倍率）、`usable_group`。部分站有 `billing_mode=tiered_expr` + `billing_expr`（按秒/按张表达式）。

两个都返回合法结构 = 真站。很多站换了前端皮，网页上看不出是 new-api，只有打这两个接口才认得出来——所以要靠扫域名，不能靠搜索引擎。

**价格换算**：new-api 内部用 USD 记价。
- 按量：`model_ratio × 2` = USD / 1M 输入 token；输出再乘 `completion_ratio`。
- 按次（`quota_type=1`）：`model_price` = USD / 次。
- tiered_expr：`u("seconds") * 系数`、`u("image_count") * 系数` 等，系数是 USD/单位。**系数为 0 表示这个维度不计费，不是免费**（例：`u("seconds")*0 + u("video_count")*5` = $5/条）。
- 最终 ¥ = USD × `price`（站点充值汇率）× 最低可用分组的 `group_ratio`。

**三个币种陷阱（踩过，会误报）**：
1. `quota_display_type == "USD"`：站点页面显示的是美元，充值可能按美元付，¥ 值可能要 ×7.2。不核充值页就不能信。
2. `price ≠ usd_exchange_rate` 且显示不是 USD：币种存疑。
3. 低于 ¥0.001/次 或 ¥0.02/M 的价格基本是占位价，真价藏在分组倍率里，不报。

这些逻辑已经全部写在 `scout-relays.ts` 里（`verify` 和 `watch`），直接用就行。

## 3. 已经做了什么

- 已知站库 `sites.json`：**547 个已验证的站**（附件）。
- 域名来源：ICANN CZDS 区文件。用户已获批 10 个 TLD：cloud club fun online shop site store top vip xyz。其中 **8 个已经下载**，正在 Claude Code 云容器里扫；**club 和 top 还没下载**（用户那边 CZDS 下载按钮失效，疑似 IP 来回跳导致）。
- 分档（`relay-scout-tier.awk`，按 NS 记录）：T3 = 停放商 NS（afternic、sedo、dan.com…，xyz 区 70% 在这里）→ 直接跳过；T2 = 注册商默认 NS；T1 = 其余（Cloudflare、自建…）；T1A = T1 里用阿里云/DNSPod/Spaceship 的（已知站几乎都在这几家）。顺序 T1A → T1，T2 以后再说。
- 云容器速度：约 50–70 个域名/秒，瓶颈是容器出口（约 50 个新连接/秒），不是 CPU。每个域名约 5.6 KB 流量。
- 8 个区的 T1A+T1 一共 1121 万个域名，按这个速度要 50–60 小时。容器闲置约 20 分钟会睡眠、杀掉扫描进程；已设每小时巡检一次叫醒，但中间仍会断。

## 4. 你（Duet）要做的两件事

### 第 1 件：给 Claude Code 会话保活（最优先）

建一个例行任务：**每 20 分钟**给 Claude Code 会话 `session_01UekbF1gSwWQtG7EViYMAwN` 发：

> 保活巡检：确认 guard.sh 守护和扫描进程在跑，已完成片数在增加；没有新低价就一句话记进度。

不用把它的回复转给用户，除非回复里出现「新低价」或「卡住」。

### 第 2 件：在你自己的电脑上扫 club、top

先做能力自检，任何一步不行就停下，告诉用户卡在哪一步、报错原文：

1. 能不能跑命令行？`node -v`，没有就装 Node 22（`npx` 随附）。
2. 能不能出站 HTTPS：`curl -sS -m 10 https://v6k.top/api/status | head -c 200`，应看到 JSON。
3. 工具能跑：
   ```
   echo v6k.top > seeds.txt
   RELAY_SCOUT_DB=./sites.json npx --yes tsx scout-relays.ts discover --seeds seeds.txt --days 0 --pages 0
   ```
   看到「验证通过」即可。

自检通过后：

4. 用你的浏览器打开 https://czds.icann.org ，**让用户自己登录**（你不碰密码）。在已获批列表里下载 `club` 和 `top` 两个区文件（`.txt.gz`）。
5. 分档取 T1A、T1：
   ```
   for tld in club top; do
     zcat $tld.txt.gz | awk -f relay-scout-tier.awk | awk -F'\t' -v t=$tld '$1!=t && ($2=="1A"||$2=="1"){print $2"\t"$1}' | sort > $tld.tiers
     grep -P '^1A\t' $tld.tiers | cut -f2 | shuf >  $tld.todo
     grep -P '^1\t'  $tld.tiers | cut -f2 | shuf >> $tld.todo
   done
   cat club.todo top.todo > todo.txt && split -l 50000 -d -a 5 todo.txt p_
   ```
6. 逐片扫，扫完一片打一个 `.done` 标记；中断后从没打标记的那片接着跑，**已打标记的不要重扫**，分片文件不要删：
   ```
   for p in p_?????; do
     [ -f $p.done ] && continue
     RELAY_SCOUT_DB=./sites.json npx --yes tsx scout-relays.ts sweep $p --conc 400 --tls 60 --hs 6000 --fast 9000 && touch $p.done
   done
   ```
   速度如果远高于 70/s，可以把 `--conc` 加到 600、`--tls` 加到 150；出现大量超时就往回调。
7. 每扫完一片，跑 `RELAY_SCOUT_DB=./sites.json npx --yes tsx scout-relays.ts watch`，看目标模型有没有比第 1 节表格更低、且币种可信的价格；有就告诉用户（站点、模型、单价、计价依据原文）。
8. 每扫完一片，把 sweep 输出里 `★ 新站 https://…` 那几行的域名（即**这一片新增**的站点）发给 Claude Code 会话 `session_01UekbF1gSwWQtG7EViYMAwN`，格式：`duet 新站：a.club b.top …`。那边会复验入库、并进同一份价格监视。

## 5. 硬规矩

- **只读**：只打 `/api/status`、`/api/pricing` 这类公开只读接口。**不注册、不登录任何中转站、不充值、不下单、不调用任何付费生成接口**。要不要花钱试单，只有用户能决定。
- **区文件只留在你自己的电脑上**：ICANN 条款不允许转发或再分发区文件，以及从区文件导出的域名清单。发回 Claude Code 的只能是**已经验证为真站的域名**（这些是公开网站）。
- 密码、token、CZDS 账号永远不进日志、不进消息。
- 价格只按第 2 节口径报，币种存疑的要标明，不许把存疑的当成新低价报给用户。
