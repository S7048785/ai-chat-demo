> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# 思考链（reasoning）渲染链路

> 记录「模型思考 → 前端折叠块」这条链上所有非显然的地方。改这条链之前先读。
> 相关：`docs/ai-model-rules.md`（`enable_thinking` 的开关与成本实测）。

## 一、链路总览

```
deepseek（OpenAI 兼容端点）
  └─ delta.reasoning_content ──► @langchain/openai 放进 additional_kwargs.reasoning_content
       └─ ChatDeepSeek 覆写 chunk 转换，打上 response_metadata.model_provider = "deepseek"
            └─ agent.stream({ streamMode: ["messages"] })
                 └─ AIMessageChunk.contentBlocks
                      ↑ core 按 model_provider 查翻译器：ChatDeepSeekTranslator
                        把 reasoning_content 翻成 { type: "reasoning", reasoning }
                          └─ toUIMessageStream()  ← @ai-sdk/langchain
                               └─ SSE: reasoning-start / reasoning-delta / reasoning-end
                                    └─ useChat 组装成 UIMessage.parts 里的 reasoning part
                                         └─ <Trace> + <ReasoningLine>（features/chat/components/reasoning-line.tsx）
```

**这条链上没有自家代码。** 早先那层 30 行的 `hoistReasoningContent`（把
`reasoning_content` 搬进 `additional_kwargs.reasoning.summary`）已经删除，原因见第三节。

## 二、关键开关：provider 标签

思考内容能不能被识别，**只取决于每块 chunk 上的 `response_metadata.model_provider`**。

- 适配器 `extractReasoningFromContentBlocks`（`@ai-sdk/langchain`）只读 `contentBlocks`
  里的 `{ type: "reasoning" | "thinking" }` 块，或 `additional_kwargs.reasoning.summary`。
  它**完全不认** `additional_kwargs.reasoning_content`。
- `AIMessageChunk.contentBlocks` 的 getter（`@langchain/core` `messages/ai.js`）：读到
  `response_metadata.model_provider` 就去全局表 `globalThis.lc_block_translators_registry`
  查同名翻译器，交给它 `translateContent()`。
- core 注册了 `["deepseek", ChatDeepSeekTranslator]`，它读
  `additional_kwargs.reasoning_content` → 产出 `{ type: "reasoning", reasoning }`。

所以 `modelProvider` 必须写 `"deepseek"`。**写 `"openai"` 会静默失效**：
`@langchain/openai` 的转换器把 `model_provider` 硬编码成 `"openai"`
（`converters/completions.js`，流式与非流式各一处），于是永远命中
`ChatOpenAITranslator` —— 它只认 `reasoning.summary`，不认 `reasoning_content`。

实测对照（同端点、同模型、`enable_thinking: true`）：

| 客户端 | provider 标签 | 含 reasoning 块的 chunk | `toUIMessageStream` 输出 |
|---|---|---|---|
| `ChatOpenAI` | `openai` | 0 / 41 | 无 reasoning 事件 |
| `ChatDeepSeek` | `deepseek` | 28 / 42 | `reasoning-start` + 21 个 `reasoning-delta` + `reasoning-end` |

## 三、被删掉的那层，以及为什么不要加回来

历史上项目自己写过一层 `TransformStream`，把 `reasoning_content` 搬进
`additional_kwargs.reasoning.summary`（适配器认这个字段）。它能用，但：

1. 它绕的是「provider 标签不对」这个根因，属于打补丁；
2. 重建 `AIMessageChunk` 时得列白名单字段，core 新增字段会被静默丢弃；
3. 依赖 langgraph `messages` 流的元组形状，切到 v3 协议事件就静默失效。

换 `ChatDeepSeek` 后三件事一起消失。**将来若又出现思考块空白，先查
`response_metadata.model_provider`，不要急着重写搬运层。**

### 为什么不能改用 `@ai-sdk/openai-compatible`

它原生处理 `delta.reasoning_content`，`@ai-sdk/deepseek` 还支持
`providerOptions.deepseek.thinking`。换成它们是「官方路线」，但会丢掉
LangChain agent + checkpointer 那套会话记忆（见 `docs/ai-memory.md`），
属于架构级改动，不做。

## 四、`ChatDeepSeek` 的几个注意点

- 默认 `baseURL` 是 `https://api.deepseek.com`，**必须**用 `configuration.baseURL`
  覆盖成阿里百炼的 OpenAI 兼容端点。
- 它自带一套 `<think>` 标签切分逻辑（给把思考写在正文里的模型用）。对本端点无影响：
  该逻辑先判断 `additional_kwargs.reasoning_content` 存在与否，存在就直接透传。
- 它要求 `DEEPSEEK_API_KEY` 或显式 `apiKey`。本项目传的是 `DASHSCOPE_API_KEY`，
  所以 `apiKey` 必须显式传，不能依赖环境变量推断。
- 将来接工具要复测：deepseek 翻译器重建 `contentBlocks` 时会读 `message.tool_calls`
  （lazy collapse），流式 partial args 可能有坑。

## 五、前端契约

- part 形状：`{ type: "reasoning", text: string, state?: "streaming" | "done" }`（`ai` 包的 `ReasoningUIPart`）。
- 一条回复可能有多段 reasoning，**同一 `<Trace>` 里每段一行**，不要各自包一层 Trace。
- 交互：流式中默认展开、结束默认收起；**用户手动点过之后以用户为准**（`open ?? running`，
  用 `undefined` 区分「没表过态」和「主动收起」）。
- 思考链排在正文上方，part 顺序必须是 reasoning → text。
- 纯思考阶段 `text` 为空，不要渲染空的 Markdown 容器。

## 六、历史会话的思考链回填

切换会话 / 刷新后仍显示旧的思考内容，来源是 checkpoint。

- checkpoint 里存的是聚合后的整条 `AIMessage`，`additional_kwargs.reasoning_content`
  是**完整文本**（`AIMessageChunk.concat` 做字典合并时会把各片字符串拼起来，
  不会只剩最后一片）。实测一轮问答后约 268 字符。
- `AiService.getHistory` **统一从 `msg.contentBlocks` 取 reasoning**，不用直接读
  `additional_kwargs.reasoning_content`：

  ```ts
  const reasoning = msg.contentBlocks
    .filter((part) => part.type === "reasoning")
    .map((part) => (part as { reasoning?: unknown }).reasoning)
    .filter((text): text is string => typeof text === "string")
    .join("")
  ```

  这样和实时流共用同一个翻译器（`model_provider` → translator），只有一条规则要记；
  多段 reasoning 也能拼起来。
- 前端 `chat-workspace.tsx` 把 `reasoning` 还原成第一个 part，**顺序必须是
  reasoning → text**，否则折叠块会跑到回答下面。
- 前提仍是第二节那个 provider 标签：`contentBlocks` 靠它才翻译得出来。

## 七、怎么验证

```bash
# 配置是否真的生效（请求体 + 响应 reasoning_content + 延迟）
node --env-file=.env --experimental-strip-types scripts/test-thinking.ts
```

端到端判断标准始终是数据：

- `usage_metadata.output_token_details.reasoning` 有没有值；
- UI chunk 里有没有 `reasoning-delta`；
- chunk 的 `response_metadata.model_provider` 是不是 `"deepseek"`。

**不看模型自述。** 任何一条不符，先怀疑 provider 标签，而不是先怀疑模型或适配器。
