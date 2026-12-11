> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# AI 域代码分布与 agent 组装

> `server/api/ai/` 放「agent 怎么搭、记忆怎么存」；`server/api/services/ai.ts` 放「agent 怎么被调用」。
> 硬规则见 `docs/agents/hard-rules.md` 第一节第 3 条；模型/端点的强制约定见 `docs/ai-model-rules.md`。

## 一、去哪看

| 想知道什么 | 去哪看 |
|---|---|
| agent 怎么搭（模型端点、middleware 链、checkpointer） | `server/api/ai/agent.ts` 的 `AgentFactory` |
| 对话怎么被调用（streamChat / chat / 历史读写 / 删会话） | `server/api/services/ai.ts` 的 `AiService` |
| 会话记忆 | `server/api/ai/checkpointer.ts`，见 `docs/ai-memory.md` |
| 每轮开关（思考 / 联网） | `server/api/ai/middleware/model-options.ts`，见 `docs/ai-middleware.md` |
| 提问次数上限 | `server/api/ai/middleware/model-max-limit.ts`，见 `docs/ai-middleware.md` |
| 请求体契约（UIMessage / thread_id） | `docs/ai-chat-contract.md` |
| 提示词 | `server/api/ai/prompts/system.ts`（**尚未接入**，见下） |

## 二、边界规则

- 新增「怎么搭 agent」的代码 → `server/api/ai/`。
- 新增「怎么被调用」的代码 → `server/api/services/ai.ts`。
- `services/ai.ts` 的 `getAgent()` 只是一行转发到 `AgentFactory.getAgent()`，业务方法不要为了拿 agent 去 import `ai/agent.ts`。
- `routes/`、`schemas/` 仍按分层留在原位：它们是 HTTP 契约，不属于 agent 域，且 `AppType` 的 RPC 类型推导从 `routes` 出。

## 三、`AgentFactory` 怎么搭

- **惰性单例**：`agentPromise` 首次调用时才 `initChatModel` + `createAgent`，之后复用同一个 agent（含同一个 checkpointer 连接）。不要每次请求新建。
- **`createModel()`**：模型名、`modelProvider`、端点、`modelKwargs` 基线都在这里。固定值见 `docs/ai-model-rules.md`，`initChatModel` 的参数落位见 `docs/langchain-initChatModel.md`。
  - `modelProvider: "deepseek"` 不能写成 `"openai"`，否则思考链静默失效（`docs/ai-reasoning.md`）。
  - `configuration.baseURL` 不能提到顶层，顶层会被静默丢弃。
  - `configurableFields: ["modelKwargs"]` 是 middleware 覆盖开关的前提，缺了开关就拨不动。
- **`buildAgent()`**：
  - `contextSchema: modelOptionsContextSchema`，与 middleware 共用同一份 schema，保证 `streamChat` 传 context 时类型对得上；
  - `middleware: [createModelOptionsMiddleware(), createModelMaxLimitMiddleware(2)]`，**顺序**是 `[ModelOptions, maxLimit]`；
  - `checkpointer: CheckpointerService.getCheckpointer()`。

## 四、systemPrompt 尚未接入

`agent.ts` 里还是注释状态：

```ts
// systemPrompt: systemPrompt,
```

`server/api/ai/prompts/system.ts` 里的 `systemPrompt` 目前**没有任何地方 import**。改提示词之前先确认它是否已接上，否则改了也不生效。
