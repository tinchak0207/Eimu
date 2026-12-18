# 资产与作用域

资产包：`pack_list`/`pack_get`、`pack_upsert`、`pack_update`、`pack_delete`。局部改名/内容/标签优先 pack_update.patch，先读保留其余字段。`pack_active` 携带 active=true 才持久化“使用此包”，false 取消；普通 asset_activate 只解析，不会设置 active。读回唯一活动包；新会话是否注入还取决于项目可见性。

完整卡：`card_list`/`card_get`、`card_create`、`card_patch`、`card_delete`。card_patch 用真实顶层 id，保留名称、种类、提示词、负面词、全部参考、LoRA、变装、审批、血统等未修改字段；同名不等于同 ID。批准/退回使用 patch.approval；替换参考先读现有 references，仅替换目标项并保留其他项与角色。卡库和画布当前状态分别确认。

画布素材：`canvas_asset_list`/`canvas_asset_get`/`canvas_asset_upsert`/`canvas_asset_update`/`canvas_asset_delete`，仅现有 text/image 契约。素材和资产包/卡不是一种 ID。

`scope_set` 修改 pack/card 的 personal/project/team 归属，团队只信服务端成员身份；`project_tags_set` 设置完整 projectIds，[] 明确清空。归属与多项目标签是不同事实，不能互相替代。画布素材支持标签，不支持 scope。

`project_list` 查项目可见资产；`share_grant` 显式授权来源项目资产到目标项目，`share_revoke` 撤销。跨项目复用不能因为同一用户而跳过分享。

`project_mount` 是 copy-on-use，返回 localCopyIds，保留 lineage；不可把内部副本继续挂用成副本的副本。`project_unmount` 解除并回收该次副本。真实使用要把返回副本锁入当前项目 cardIds，解除时解锁；现有前端交界未 ACK 就只报告后端挂用状态，不能声称生成已使用。所有写后读回；显式失败如实保留，不绕过可见性。

挂用回执后的界面接续：`library_history(action:"client_action",client_action:"canvas_mount_sync",projectId,operation_id,locked:localCopyIds,unlocked:[])`；解除使用 locked:[]、unlocked:原副本ID。复用画布现有 applyMountCopyChange，持久 cardIds 读回一致才 completed。目标画布未挂载则 unavailable，不能用 API 挂用记录替代生成注入的实际锁定集。
