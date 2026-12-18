# 跨资料库定位

1. 根据用户目标，分别调用 `library_history(action:"list")`、`library_projects(action:"list")`、`library_assets(action:"pack_list")`/`card_list`、`library_conversations(action:"list")`。只查相关域；没有命中就说没找到，不能凭主题编造资产。
2. 用真实 ID 读详情：history `get`、projects `read`/`review`、assets `pack_get`/`card_get`、conversations `get`。名称相同要结合时间、项目、内容判别；只有仍存在不可推导歧义才问一句。
3. 数据操作与视图操作分开。读到了对象不等于页面已经打开。`library_history(action:"client_action",client_action:"open_history"|"open_assets"|"open_conversations"|"open_project"|"open_conversation",operation_id)`；目标 id/ids/projectId/sessionId 按 schema 直接放顶层，不自造 params 字段。等待客户端回执。
4. 批量动作以真实选中 ID 为集合，保留每项成功/失败/未知；不把部分成功说成全部完成。删除、公开发布只操作用户授权集合。

同一业务重试沿用原 operation identity。请求超时可能已执行：先读取目标状态，客户端动作查原操作 ACK，不新建身份重复投递。没有回收站/恢复接口的对象，不能承诺可恢复。

客户端动作管理直接用 `library_history` 的 `client_status`/`client_cancel`/`client_resume`，operation_id 必须是原登记身份。resume 仅限导航；取消不等于删除已经产生的媒体，也不让 unknown 变成未提交。任务进度用 `task_status(taskId,operation_id)`；工具验证当前用户和原幂等操作的对应关系，不能拿另一条任务ID冒充。
