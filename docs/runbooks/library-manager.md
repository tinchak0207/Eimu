# 资料库管家：接入与候选验收

状态：2026-11-27 本地候选，尚未发布生产。文中的运行证据只适用于该候选，不代表所有动作已完成验收。

## 使用与注册

用户直接提出资料库任务，主 Agent 派遣 `library-manager`。例如“找到我收藏的角色图，挂进这个项目，再打开项目”。普通模式也接这一路；用户无需开启猛兽模式。专家权限限定当前已验证账号，不是跨用户管理员。

注册唯一来源为 `src/lib/agent/expert-registry.ts`；身份与交付约束在 `library-manager-persona.ts`、`library-manager-delegate.ts`。实际席位分别位于 `services/opencode-runtime/opencode.json` 和 `services/gateway/expert/opencode-agents.json`。新增席位与四个新工具的隔离权限由 `bun tools/codegen/export-expert-agents.ts --library-only` 定点同步；检查用同命令加 `--check`。不要全表重导旧专家权限。

执行工具为 `library_assets`、`library_history`、`library_projects`、`library_conversations`。其他专家显式禁用这四个写管理工具，通过派遣完成。管家允许实际查看图片、视频和必要历史读取，不开放万能 shell、任意 HTTP 或 SQL。

技能原本在 `skills/library-manager/`，发布镜像在 `services/opencode-runtime/skills/library-manager/`；六个 recipe 分别为 library-index、generation-history、project-review、project-lifecycle、assets-and-scope、conversation-continuity。参数与动作以当前工具 schema 为准。

## 能力域和回执

| 工具 | 候选动作数 | 范围 |
| --- | ---: | --- |
| library_assets | 23 | 包与完整卡 CRUD、持久活化、scope、项目标签、挂用解除、分享授权、画布资产 CRUD |
| library_history | 17 | 搜索详情、收藏、批量删除/清空、资产保存、分享链、血缘、重跑准备、真实客户端操作及其查询/取消/恢复、任务终态查询 |
| library_projects | 19 | 画布项目读取/审阅/选版本/候选/导入/分支/快照分享/撤销/主素材/更新删除，以及创作项目六动作 |
| library_conversations | 6 | 本人主会话 list/get/transcript/create/fork/delete；fork 复用原路由并保留排他消息边界 |

`prj_` 是创作项目归组；`canvas-` 是画布工程，不能把两种 ID 互换。历史 `taskVersions` 与节点 `nodeVersions` 分别处理，不能混成同一版本状态。

历史工具的 17 个客户端动作包括资料库/项目/对话导航、下载导出、真实重跑，以及资产批准/退回/替换/重新生成、镜头批准/退回、审阅 CSV/ZIP、挂用同步。它们须由真实浏览器 ACK；未挂载对应用户与画布时返回 unavailable，排队或 accepted 不等于 completed。下载回执只证明请求已发出，不保证用户磁盘已保存。

业务接口以 B-key 权威 owner 经 `withVerifiedLibraryRequest` 调原路由；身份只绑定进程内同一个 Request，闭包结束清理。外部头、模型填写的 userId、gateConfirm 都不能产生授权。操作交付包含 `operations/changedIds/evidence/unresolved`；准备或待创作专家接续写 `nextAction`，不冒充完成。

## 本地独立证据索引

候选站点 13999、gateway 18081、OpenCode 14096、隔离 PG 15433、独立 blob 18082。QA账号 990201；凭证只保留在受限候选环境文件，不复制到文档。

| 证据位置 | 真实断言与边界 |
| --- | --- |
| `/tmp/library-projects-independent-hack-20261127/assertions.json` | 两镜头版本采用仅改变目标镜头；其他镜头/音频保全；重放与不同节点并发；fork重建ID与引用、花费归零；分享快照在原项目改动后不变、撤销不可读；新建主会话读取/转录/删除 |
| 同目录 `cross-user-assertions.json` | 990202不能读/采用/fork/分享他人项目，不能读他人会话；外用户删除不改变owner记录 |
| 同目录 `creative-lifecycle-assertions.json` | 创作项目创建、改名、归档/取消归档、会话挂入移出保全原归属、外用户拒绝、仅删除本轮QA夹具 |
| 同目录 `coverage.json` | 上述真实HTTP请求与响应索引；不是仅凭HTTP码判定 |
| 同目录 `frozen-action-inventory.json` | 当前四工具与客户端枚举清单；仅为接线索引，不是功能验收证据 |
| `/tmp/library-expert-qa-20261127/share-cold-hack-C.txt`、`share-cold-hack-C-fixed.txt` | C独立冷进程发现丢prompt反例；修复后重新验证真实prompt恢复、公开无owner/entryId、撤销后不可读 |

另有C换手归属回执证据 `scope-receipt-independent-C.txt`：包team请求实际降personal并明确说明；卡仅保存字段不冒充成员验证；独立读回一致。取消态无产物fixture的task_status证据 `task-status-exact-op-C.txt`、`task-status-foreign-C.txt`：精确操作身份可读，短前缀及外用户不可读；不是生成成功证据。

项目/会话作者 C，以上项目/会话真实HTTP Hacker A。资产与Canvas桥作者 A，由 B/C及父真实浏览器换手验收；其结论以父汇总的原始回执为准。本文件不把作者自验或类型检查当成功证据。QA项目夹具保留供浏览器复核。

下载边界：真实浏览器已触发下载请求，IAB随后取消且0字节，磁盘文件落盘未验。证据 `browser-download-cancellations.json`。自动工具与手动点击结果一致，外部浏览器受网络策略阻断；本轮停止重试，未改产品绕过环境限制。

跨页历史/对话导航已有真实客户端ACK及父浏览器证据：`open-history-tool.txt`、`open-conversations-tool.txt`、`history-navigation.png`、`conversations-navigation.png`。导出在跨页收件修复后，`history-json003-tool.txt`记录真实download_requested、format=json、entries=1；这证明下载payload已构造并触发，不能推出磁盘已落盘。父已另验旧会话47d8在reload后恢复画布与完整聊天、401消失，截图 `reload-restored-canvas.png`。作品导航权威executed、source47d8、owner990201、attempt1，见open-project-final-status.txt及父截图works-navigation.png；返回会话也executed。参考图替换最终验收见下方C独立证据。

## 验收边界与跳过项

用户已明确“先不用了”测试配置和真生成，本轮停止供给准备、worker接线和真实生成验收。没有提交生成，没有复制生产凭证，没有生产发布。历史重跑/微调与Canvas regenerate的真实出图终态标为**本轮跳过**，不再写成等待用户追加操作。

已接的重跑链为：本人源历史→rerun_prepare读真实原配方与当前价→原工具confirmSpend→浏览器重读配方及报价→原submitLibraryHistoryReruns→durable job→task_status→历史与血缘读回。微调prompt/modelId/imageSize沿同一helper传递；retryOfTaskId及workflow.sourceHistoryId在任务投影中形成血缘。幂等键为rerun-<operation_id>-<0..7>，未知副作用保留原身份不重投。client_resume仅允许纯导航pending/unknown/failed显式同ID恢复，并递增attempt隔离旧ACK；executed返回旧回执不重执行，cancelled拒绝恢复，下载及写入拒绝重放。Canvas重新生成仍走原画布handler和持久卡读回，不以prepare或accepted当完成。

重跑执行合同本轮经A换手源码审查及真实HTTP拒绝边界核查：缺源404、不支持原配方422、缺任务404保留未知、非法操作身份400。证据 `/tmp/library-projects-independent-hack-20261127/rerun-contract-readonly-hack.json`。这些合法拒绝不证明重跑出图成功。审查发现operation前缀别名，已收紧完整index后缀，C换手验证精确op可读、短别名及外用户不可读。B补客户端accepted任务登记前的owner+operation核实后，A换手真实HTTP核不存在任务/短op别名/外owner三例均保存unknown，且独立SQLite登记前后为0，证据同目录 `ack-owner-operation-independent-A.json`。仅pending操作夹具与取消态零产物任务用于对抗验证，没有提交生成。

团队归属完整复用旧接口：scope_set返回实际effectiveScope/scopeApplied；包请求team而成员查询未确认时，原接口降为个人，回执明确未完成共享。卡原接口只保存归属字段，其teamMembershipVerified=false；不能把存入team字段等同合法成员验证。旧产品的跨owner团队聚合未接全，本轮不新造团队系统、不宣称跨成员共享已验证。

运行能力边界：候选缺已核实provider、worker与可用计费执行身份；本地Web认证bypassBilling不等于worker免计费。现成worker入口是worker/generation-worker.ts。用户成本口径以src/lib/billing/plans.ts及实时prepare为准：普通包9.9元/100币，报价1币时额度摊销0.099元/张。上游公开价不证明实际key路由或可用性；核价原始响应留在同证据目录yyds-prices.json，本轮不据此提交生成。

资产退回修复由C换手走真实客户端：新操作executed/completed，原库rejected及理由一致；证据 `/tmp/library-expert-qa-20261127/canvas-asset-reject-fixed-tool.txt` 与 `canvas-card-reject-fixed-readback.json`。保留旧unknown反例，父截图为实际界面证据。参考图替换另发现dataURL与持久blob URL比较导致unknown，已复用原refreshCharacterCards同步canonical引用；会话恢复另修为先载入primary真实工程身份，再允许快照回填，失败保留恢复机会，旧sid异步不覆盖新会话。恢复effect以primary标量观察索引水合，避免依赖不稳定context形成循环。父已真见“QA资料库审阅画布”及QA第1镜；C以新意图replace003换手完成：工具executed/completed，原卡库读回canonical URL，媒体HTTP200、PNG1472×1209，与用户原图逐像素相同，证据canvas-replace003-tool.txt与canvas-replace003-readback.json。旧unknown和目标未挂载unavailable反例保留，不靠重投旧ID取得成功。所有结果仍限本地候选，生产版本未变。

资产审阅ZIP与镜头审阅ZIP各执行一次，真实回执均executed/completed、exported=1、skipped=0、download_requested，证据 `/tmp/library-expert-qa-20261127/canvas-final-zips-tool.txt`。它们证明ZIP内容构造和下载请求触发；受上述浏览器环境限制，磁盘落盘仍未验证，不写成文件已保存。
