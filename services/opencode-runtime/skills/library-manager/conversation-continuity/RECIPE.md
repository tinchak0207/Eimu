# 对话连续性

`library_conversations(action:"list")` 列当前账号会话；`get` 读指定会话消息，`transcript` 读转录，`create` 建新会话，`fork` 从指定会话分叉，`delete` 删除用户明确指定会话。ID 来自目录，不猜。`chat_history_search` 搜历史内容片段，不是完整目录或完整消息，命中后再读真实会话核对。

`fork` 复用原“从此处分叉”接口，传真实 `sessionId`；可选 `upToMessageId` 必须来自消息回执，是排他边界，只复制该消息之前的内容。要包含用户选中轮时，传下一轮用户消息 id；最后一轮省略边界，复制全场。原会话保留，回执取得新 `session_id` 后再读取核对；未确认回执时不盲目重建。分叉本身不生成媒体，也不代表已打开新对话。

当前对话列表的搜索只按显示标题客户端过滤；“打开续聊”是恢复指定会话及消息/SSE，不是把旧消息复制进新会话。用 `library_history(action:"client_action",client_action:"open_conversation",operation_id,params)` 指定真实 sessionId，客户端 ACK 后才报已切换。create 只建会话，未发送任何消息，不能称已开始执行新任务。

旧会话仍保留，除非用户要求删除。新建 temporary 按既有 schema 与用户意图，不私自把永久会话改临时。删除后读取目录确认；无法读回标未知。项目归组与项目内聊天标题用 `library_projects.chat_assign/chat_unassign` 和 creative_*，按 project-lifecycle 配方保留其他归属；不是上游会话的独立改名。没有已确认的收藏或独立导出接口，不能伪造已完成；读取 transcript 的 JSON 不是下载完成。

主对话、专家子会话、上游模型会话身份不同；工具解析当前账号和浏览器父会话，不把自己的 expert sessionId 传成用户想打开的历史会话。
