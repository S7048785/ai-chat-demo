> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# 会话契约（UIMessage / thread_id / 开关）

> 改 `routes/ai.ts`、`schemas/ai.ts`、`AiService.streamChat`，或动前端发送逻辑之前先读。
> 最重要的那条在第三节：**不要改成发全量 messages。**

## 一、两个端点

| 端点 | 请求体 | 说明 |
|---|---|---|
| `POST /api/ai/chat-stream/:threadId` | `{ messages: UIMessage[], thinking?: boolean, search?: boolean }` | 主力端点，流式，走 AI SDK 的 UI Message Stream |
| `POST /api/ai/chat/:threadId` | `{ text, img_url? }` | 非流式老端点，未改造 |

- 两个端点的 `thread_id` 都走 URL 路径参数；历史由 checkpointer 按 `thread_id` 维护，**前端不传历史**。
- `chat-stream` 后端用 `toBaseMessages`（`@ai-sdk/langchain`）转成 LangChain 消息，再取最后一条 human 交给 agent。
- 非流式端点没有开关参数，固定传 `context: { thinking: true, search: true }`。

## 二、thinking / search

两个字段都 `z.boolean().default(true)`：不传即保持接入 middleware 之前的行为，老调用方不受影响。

- 关闭思考：没有 reasoning 数据，前端思考块不渲染，每轮少约 40% 延迟（实测见 `docs/ai-model-rules.md` 第六节）。
- 关闭联网：`prompt_tokens` 从约 7000 掉到约 49，模型只凭训练数据作答，不会带 `[n]` 引用。

两者的落地方式是 `createModelOptionsMiddleware` 按 context 覆盖本轮 `enable_thinking` / `enable_search`，见 `docs/ai-middleware.md`。

## 三、绝对不要改成发全量 messages

前端只放**最后一条 user 消息**。原因不是省流量，是正确性：

- `toBaseMessages` 不保留 `UIMessage.id`（`convertUserContent` / `convertAssistantContent` 只取 content 和 tool_calls）；
- LangGraph 的 `messages` reducer 靠 id 去重，没有 id 就当场生成新 UUID 并**追加**。

所以发全量 = checkpoint 里每轮再叠一份历史，模型下一轮读到重复问答对，开始自我复读。

将来若真要让前端做历史真源，必须先用 `new RemoveMessage({ id: REMOVE_ALL_MESSAGES })` 清空 checkpoint 再写。

## 四、历史回读的形状

`getHistory` 从 checkpoint 读 messages，转成前端渲染用的结构：

```ts
{ role: "user" | "assistant", content: string, images: string[], reasoning: string }
```

- `images` 从 content 里的 image block 取 url（上传后是 OSS 公网 url，不是 base64）；
- `reasoning` 从 `contentBlocks` 里取 reasoning 块，和实时流共用同一套翻译器；
- 纯图片消息没有文本，会话标题兜底为 `[图片]`。
