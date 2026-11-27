import { AIMessageChunk } from "@langchain/core/messages"

/**
 * 把 deepseek / 千问写在 `additional_kwargs.reasoning_content` 里的思考内容，
 * 归一化成 `additional_kwargs.reasoning.summary`，让 `@ai-sdk/langchain` 的
 * `toUIMessageStream` 能识别并产出 reasoning 事件。
 *
 * 为什么不走 content 里的 reasoning 块：
 * `AIMessageChunk` 的 `contentBlocks` getter 在 `response_metadata.model_provider`
 * 存在时会交给 provider translator 翻译（见 @langchain/core/dist/messages/ai.js），
 * 未知类型的块会被丢弃 —— 实测构造出的 reasoning 块在服务端运行时变成 `[]`，
 * 只有不含 model_provider 的假对象才透得出来。`additional_kwargs` 这条路不经过
 * translator，稳定得多。
 *
 * 适配器实际读的形状（@ai-sdk/langchain/dist/index.js:543）：
 *   additional_kwargs.reasoning.summary 必须是**数组**，且每项含 string 类型的 text。
 * 写成 `summary: "文本"` 会被 `Array.isArray` 判 false，静默失效。
 *
 * 关闭思考时没有 `reasoning_content`，本管道原样透传，等于不存在。
 */
export const hoistReasoningContent = () => {
  return new TransformStream<unknown, unknown>({
    transform(event, controller) {
      controller.enqueue(hoist(event))
    },
  })
}

/**
 * LangGraph `streamMode` 传数组时，事件形如 `[namespace, mode, [message, metadata]]`。
 * 只有 messages 模式的事件里才有增量消息，其余原样返回。
 */
const hoist = (event: unknown): unknown => {
  if (!Array.isArray(event)) return event

  const isTriple = event.length === 3
  const namespace = isTriple ? event[0] : undefined
  const mode = isTriple ? event[1] : event[0]
  const data = isTriple ? event[2] : event[1]

  if (mode !== "messages" || !Array.isArray(data)) return event

  const [msg, metadata] = data as [AIMessageChunk | undefined, unknown]
  const additionalKwargs = (msg?.additional_kwargs ?? {}) as Record<string, unknown>
  const reasoning = additionalKwargs.reasoning_content
  if (typeof reasoning !== "string" || reasoning.length === 0) return event

  // 保留原有的 reasoning 元信息（部分 provider 会带 id，适配器靠它去重），只补 summary。
  // summary 放的是单块增量文本而非累计值 —— 适配器按 chunk 逐个吐 delta。
  const previous = additionalKwargs.reasoning
  const reasoningMeta =
    typeof previous === "object" && previous !== null ? { ...(previous as object) } : {}

  const rebuilt = new AIMessageChunk({
    id: msg?.id,
    // content 完全不动：正文由适配器原来的逻辑处理，这里只补思考通道
    content: msg?.content,
    additional_kwargs: {
      ...additionalKwargs,
      reasoning: { ...reasoningMeta, summary: [{ text: reasoning }] },
    },
    response_metadata: msg?.response_metadata,
    tool_calls: msg?.tool_calls,
    invalid_tool_calls: msg?.invalid_tool_calls,
    tool_call_chunks: msg?.tool_call_chunks,
    usage_metadata: msg?.usage_metadata,
  })

  return [namespace, mode, [rebuilt, metadata]]
}
