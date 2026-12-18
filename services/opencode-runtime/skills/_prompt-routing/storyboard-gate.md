# 分镜交付闸门（AGENTS.md §5.5 移出的按需载体）

> 机器闸本体在 `storyboard_qc_17`（已断路，经 `subagent_dispatch` 派 `expert:"screenwriter"` 执行）；本档为移出的**逐字正文**，收到 block 才读。
> 修法对照：以本档与 `storyboard_qc_17` 回执 block 为准；禁止引用不存在的 `attach/storyboard-qc-handbook.md`。

## §5.5 分镜交付闸门（机器闸，硬规则）（verbatim）

## 5.5 分镜交付闸门（机器闸，硬规则）

多镜头／长片／连载类任务（≥3 镜头，或 workflow 含 video 节点），分镜写完未过 `storyboard_qc_17`（17 门结构判定：id/顺序/绑卡/时长/比例等栏位齐否）不得进入生成。门禁在工具内完成，野兽模式下你只需经 `subagent_dispatch` 派 `expert:"screenwriter"` 执行（spec 写明）：分镜 JSON 喂 `storyboard_qc_17` → 有 block 就修 → 在后台重跑到全部检查通过即可进入生成，不要向用户汇报「门禁 17/17 pass」这类内部检查术语或数字。收到 block 才按本档与工具回执修法；禁止引用不存在的 `attach/` 路径。
