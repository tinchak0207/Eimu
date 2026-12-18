# 作品审阅与版本

`library_projects(action:"review",projectId)` 取得真实镜头、候选、版本、当前采用与 stale 信息；再按实际媒体地址用 `read_image`、`video_evidence`/`video_analyze` 检查内容。先看全部用户指定镜头与不可牺牲内容，不以结构完整冒充审阅。

`taskVersions` 是已生成的成果版本，`nodeVersions` 是工作流节点参数/编辑版本。两者不能互换。`select_version` 的 version 必须来自 review.taskVersions；`select_candidate` 的 candidateId 必须来自真实候选。不要用 workflow_rollback 代替采用旧成果。

采用只动用户指定镜头，保留其他镜头、音轨、输入和机位指纹。读回 review，确认 adopted/pinned 真实改变、其他镜头未被覆盖。stale 是旧稿或依赖变化，不等于当前交付；未知版本/母版状态不变成空或失败。

卡的批准/退回/替换参考可用 `library_assets(action:"card_get")` 后 `card_patch`；approval 对象与 references 以实际契约完整保留。若用户当前打开的是画布内卡/审阅面板，走现有客户端交界同步画布状态，只有卡库改了不能声称画布也更新。退回仅写理由与状态，不自动生成、不花钱。指定重生成才进入既有生成执行链并核授权。

实际审阅界面动作通过 `library_history(action:"client_action",operation_id,client_action,projectId,...)`：

- `canvas_asset_approve`/`canvas_asset_reject`：cardId 或 cardIds，退回带 reason。
- `canvas_asset_replace`：cardId、referenceIndex、已有用户图片 referenceUrl；复用安全下载和 UI 上传/压缩/替换处理器，不偷读本地 File。
- `canvas_asset_regenerate`：cardId、referenceIndex；gateway 以服务端实际 full/auto 放行后才调原 UI 生成处理器，其他模式明确拒绝，不造确认参数；不可用 card_patch 冒充生成。
- `canvas_shot_approve`/`canvas_shot_reject`：shotId 或 shotIds，退回带 reason。
- `canvas_assets_export`/`canvas_shots_export`：format=csv/zip，ids 可选；复用原面板导出器，skipped>0 是 partial，不报全部导出。

projectId 必须是当前挂载画布真实 ID，不把创作项目 prj ID 混入。未挂载、账号不匹配回 unavailable；先打开对应画布再执行。处理器完成并读回持久状态才收到 completed；unknown 不重复执行。导出 ACK 只说明浏览器请求下载，不承诺用户磁盘上已经收妥。
