# 思考链（reasoning）渲染链路

> 记录「模型思考 → 前端折叠块」这条链上所有非显然的地方。改这条链之前先读。
> 相关：`docs/ai-model-rules.md`（`enable_thinking` 的开关与成本实测）。

## 一、链路总览

```
deepseek（OpenAI 兼容端点）
  └─ delta.reasoning_content ──► @langchain/openai 放进 additional_kwargs.reasoning_content
       └─ agent.stream({ streamMode: ["messages"] })
            └─ hoistReasoningContent()   ← 本项目补的归一化层
                 └─ toUIMessageStream()  ← @ai-sdk/langchain
                      └─ SSE: reasoning-start / reasoning-delta / reasoning-end
                           └─ useChat 组装成 UIMessage.parts 里的 reasoning part
                                └─ <Trace> + <ReasoningLine>（features/chat/reasoning-line.tsx）
```

## 二、适配器只认两个来源

`@ai-sdk/langchain` 的 `extractReasoningFromContentBlocks`（`dist/index.js:531`）只看：

1. `contentBlocks` 里的 `{ type: "reasoning", reasoning }` 或 `{ type: "thinking", thinking }` 块；
2. `additional_kwargs.reasoning.summary`（Anthropic 风格）。

**它完全不认 `additional_kwargs.reasoning_content`**（全文件 0 次出现），而 deepseek 恰好只写这个字段。
不做归一化，适配器一个 `reasoning-delta` 都不会发——表现为「模型明明思考了（`output_token_details.reasoning` 有值），前端什么都不显示」。

## 三、两个坑（都实际踩过）

### 坑 1：不要走 content 里的 reasoning 块

把 `reasoning_content` 搬进 `content: [{ type: "reasoning", reasoning }]` 看起来最自然，离线假对象也测得过，
但**在真实服务端会失败**：`AIMessageChunk` 的 `contentBlocks` getter 在 `response_metadata.model_provider`
存在时会交给 provider translator 翻译（`@langchain/core/dist/messages/ai.js:94`），未知类型的块被丢弃 →
`contentBlocks` 返回 `[]`。

真实 chunk 一定带 `model_provider`，所以这条路线上必然是空的。**改走 `additional_kwargs`，它不经过 translator。**

### 坑 2：`reasoning.summary` 必须是对象数组

```js
// 适配器实际读法（dist/index.js:543）
if (additionalKwargs?.reasoning && Array.isArray(additionalKwargs.reasoning.summary)) {
  for (const item of additionalKwargs.reasoning.summary)
    if ("text" in item && typeof item.text === "string") parts.push(item.text)
}
```

正确形状是 `reasoning: { summary: [{ text: "增量文本" }] }`。
写成 `summary: "增量文本"` 会被 `Array.isArray` 判 false，**静默失效**，没有任何报错。

## 四、为什么不用官方 AI SDK provider

`@ai-sdk/openai-compatible` 原生处理 `delta.reasoning_content`（`dist/index.js:835`），
`@ai-sdk/deepseek` 还有 `providerOptions.deepseek.thinking = { type: 'enabled' | 'disabled' }`。
换成它们是「官方路线」，但会丢掉 LangChain agent + checkpointer 那套会话记忆（见 AGENTS.md 第四节），
属于架构级改动。当前选择：保留 agent，补一层 30 行的归一化。

## 五、前端契约

- part 形状：`{ type: "reasoning", text: string, state?: "streaming" | "done" }`（`ai` 包的 `ReasoningUIPart`）。
- 一条回复可能有多段 reasoning，**同一 `<Trace>` 里每段一行**，不要各自包一层 Trace。
- 交互：流式中默认展开、结束默认收起；**用户手动点过之后以用户为准**（`open ?? running`，
  用 `undefined` 区分「没表过态」和「主动收起」）。
- 思考链排在正文上方，part 顺序必须是 reasoning → text（历史回填时也要保持这个顺序）。
- 纯思考阶段 `text` 为空，不要渲染空的 Markdown 容器。

## 六、历史回填

`additional_kwargs.reasoning_content` 会随 `AIMessageChunk.concat` 落到 checkpoint 里，
所以 `AiService.getHistory` 直接读 `msg.additional_kwargs.reasoning_content` 即可，
前端在 `chat-workspace.tsx` 里把它还原成第一个 part。实测：一轮问答后 checkpoint 里该字段约 190 字符。

## 七、怎么验证

```bash
# 1. 配置是否真的生效（请求体 + 响应 reasoning_content + 延迟）
node --env-file=.env --experimental-strip-types scripts/test-thinking.ts

# 2. 端到端：真实 agent 跑一轮，统计 UI chunk 类型
#    期望看到 reasoning-delta 若干、text-delta 若干，且 reasoning 内容非空
```

判断标准始终是数据：`usage_metadata.output_token_details.reasoning` 有没有值、
UI chunk 里有没有 `reasoning-delta`，**不看模型自述**。
