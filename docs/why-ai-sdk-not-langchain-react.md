> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# 为什么用 AI SDK，而不是 `@langchain/react`

> 2026-11-26 试做过、跑通后回滚（分支 `refactor/langchain-react` 未提交即删除，master 停在 `78256a2`）。记结论，免得再来一遍。

## 一、结论

| 层 | 选型 |
|---|---|
| 前端流式对话 | **AI SDK（`ai` + `@ai-sdk/react` 的 `useChat`）** |
| 后端流式端点 | 自定义 SSE：`POST /api/ai/chat-stream/:threadId`，只收 `{ text }` |
| AI 编排 | LangChain agent（`createAgent` + `initChatModel`）——这一层不变 |

LangChain 管「跟模型说话」，AI SDK 管「把流推到界面」。`@langchain/react` 想抹掉这条边界，代价是后端必须说 LangGraph 的协议。

## 二、关键差异：协议谁定

| | AI SDK `useChat` | `@langchain/react` `useStream` |
|---|---|---|
| 定位 | 传输无关的 UI 流层 | LangGraph **Agent Server 协议 v2 客户端**，协议写死 |
| 后端形状 | 任意 SSE，按 UI Message Stream 吐事件即可 | 必须做 `state`/`commands`/`stream/events` 三端点 + 协议信封 `{type:"event",seq,event_id,method,params}` |
| 只发「最新一句」 | 能（`prepareSendMessagesRequest` 压成 `{ text }`） | 不能，`submit()` 发 `run.start`，input 被当状态更新 |

## 三、想接有三条路，都不便宜（本次走的 ①）

| 方案 | 成本 | 问题 |
|---|---|---|
| ① 后端实现协议 v2 | **实测新增 5 文件、约 600 行** | 只是协议子集，永远「能跑」不是「兼容」 |
| ② 自定义 `AgentServerAdapter` | 相近，更难调 | 逻辑压进浏览器，服务端契约更隐晦 |
| ③ 另起 `langgraph dev` | 最重 | 多一个进程；checkpointer、会话列表、OSS 全要迁 |

## 四、为什么不划算

1. **规模不匹配**：demo 只有一个 agent、无工具、无子图、无 interrupt，为换一个 hook 多养一层协议。
2. **升级风险不对称**：手写的是私有子集，SDK 小版本改事件语义就得跟着改；UI Message Stream 是面向所有后端的稳定契约。
3. **违约金式约束**：改 `values` 形状、流中插提示、只发最新一句，都得先迁就 SDK 的合并逻辑（sealed id、`maxStep`、乐观回显对齐）。
4. **可观测性变差**：现在 curl 一个端点就懂；协议化后一个气泡靠 `messages` + `values` + `lifecycle` 三方对齐。

## 五、什么情况该反过来选

后端本来就是 **LangGraph Platform / `langgraph dev`**，或需要 **interrupt/HITL、子图与子代理可视化、多模态、checkpoint 分支**。一句话：要么整个后端就是 LangGraph Server，要么别只接它的 hook。

## 六、重做前先看这 4 个坑

1. `streamMode` 别传数组：`"messages"` 产出 `[chunk, meta]`，`["messages"]` 多包一层 `[mode, [chunk, meta]]` → HTTP 200 却一个 token 都不发。
2. `message-start` 的 id 用 `chunk.id`（`chatcmpl-...`），否则 `values` 回照时出现重复气泡。
3. SSE 先写 `: connected\n\n` 刷头，否则 `submit()` 卡在等 pump ready；run 结束必须发 `values`，否则未落库的流式消息被丢弃。
4. 前端：`apiUrl` 必须绝对地址；不能 SSR 渲染 `useStream`。
