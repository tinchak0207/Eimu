# 项目生命周期

创作项目 `prj_...` 是聊天与画布的归组；作品画布 `canvas-...` 是具体节点/镜头/采用稿。两套 ID 不混用。创作项目用 `library_projects` 的 `creative_list`/`creative_create`/`creative_update`/`creative_delete`，update 的 title 改名、archived=true 归档、false 解除归档；未提供字段保留。只删除用户明确指定项目。

聊天归组用 `chat_assign(projectId:真实prjID,chat:{sessionId,...})`，可设置项目内标题、titleSource、canvasIds、primaryCanvasId、archived；只改指定字段，未给 canvasIds 保留原列表。`chat_unassign(projectId,sessionId)` 移出项目，不等于删除历史对话。读回 creative_list，核对原有其他聊天与画布归属没有被覆盖。不要把项目内聊天标题说成已改上游会话标题。

`library_projects`：`list` 找项目，`read` 读完整内容，`update_project` 只改用户指定字段；保留未给字段。`import_script` 以完整剧本与引用导入，回 sampleDraft 只是草稿，不是已试拍或已生成。不要因导入成功承诺成片。

`fork` 复用现有采用稿与音轨创建独立项目，读回新旧 ID，确认是新项目而非覆盖。`share` 发布当时的不可变公开快照；`read_share` 看快照，`revoke_share` 撤销。后续源项目修改不自动修改已发布快照。公开副作用必须在用户真实授权范围内。

`masters` 读母版。known=false 是未知，不能说没有母版。`delete` 删除真实指定项目，支持的批量字段以 schema 为准；不要通过降低/删除用户内容来满足指标。

打开项目走 `library_history.client_action` 的 open_project，使用真实 projectId 和稳定 operation_id，等待前端 ACK。数据 fork/采用/更新成功与界面已打开分别验收。
