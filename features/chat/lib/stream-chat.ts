/**
 * 手写聊天请求 + SSE 解析（替代 AI SDK 的 useChat / DefaultChatTransport）。
 *
 * 为什么换：AI SDK 的流式协议由 `@ai-sdk/langchain` 在服务端生成，Python 侧没有
 * 等价库。现在协议由我们定：每条 `data: {json}` + 空行，事件类型见 StreamEvent。
 *
 * 将来如果 `langchain-vercel-ai-sdk-adapter` 可用，只需要把服务端改成 AI SDK 的
 * UI Message Stream、把这里换成 useChat，业务组件不用动。
 */

import { ApiError, apiUrl } from "@/lib/api-client"

export type StreamEvent =
  | { type: "reasoning-delta"; delta: string }
  | { type: "text-delta"; delta: string }
  | { type: "done"; usage?: Record<string, unknown> | null }
  | { type: "error"; detail: string }

export interface StreamChatInput {
  threadId: string
  text: string
  /** 已上传到 OSS 的公网 url */
  images: string[]
  thinking: boolean
  search: boolean
  signal?: AbortSignal
}

/**
 * 发起一轮对话并按事件顺序 yield。
 *
 * 用法：`for await (const ev of streamChat(...))`。
 * 非 2xx 时抛 ApiError（读后端的 detail）；流中途的错误由服务端以
 * `error` 事件下发，调用方自己决定展示方式。
 */
export async function* streamChat(input: StreamChatInput): AsyncGenerator<StreamEvent> {
  const res = await fetch(apiUrl(`/api/ai/chat-stream/${encodeURIComponent(input.threadId)}`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({
      text: input.text,
      images: input.images,
      thinking: input.thinking,
      search: input.search,
    }),
    signal: input.signal,
  })

  if (!res.ok) {
    const detail = await res
      .json()
      .then((body: unknown) => (body as { detail?: unknown })?.detail)
      .catch(() => null)
    throw new ApiError(res.status, typeof detail === "string" ? detail : `请求失败（${res.status}）`)
  }
  if (!res.body) throw new ApiError(500, "响应没有可读的流")

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      // stream: true —— 一个多字节汉字可能被切在两个 chunk 之间
      buffer += decoder.decode(value, { stream: true })

      // SSE 以空行分帧；JSON 里的换行已被转义成 \n，不会误切
      let boundary = buffer.indexOf("\n\n")
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary).trim()
        buffer = buffer.slice(boundary + 2)

        if (frame.startsWith("data:")) {
          const payload = frame.slice("data:".length).trim()
          if (payload) yield JSON.parse(payload) as StreamEvent
        }
        boundary = buffer.indexOf("\n\n")
      }
    }

    // 收尾：服务端最后一帧可能没有尾随空行
    const tail = (buffer + decoder.decode()).trim()
    if (tail.startsWith("data:")) {
      const payload = tail.slice("data:".length).trim()
      if (payload) yield JSON.parse(payload) as StreamEvent
    }
  } finally {
    // 提前 break（组件卸载 / 用户中断）时释放连接
    reader.releaseLock()
  }
}
