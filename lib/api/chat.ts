/**
 * 聊天域端点。业务代码只调这些具名方法，路径与请求体只在这里出现。
 *
 * 契约与后端 `backend/app/api/schemas/chat.py` 一一对应，改一侧要同步另一侧。
 */

import { ApiError, apiFetch, apiUrl, readErrorDetail } from "./client"
import { readSseData } from "./sse"

/** 侧边栏会话列表项 = GET /api/ai/sessions 的 sessions 数组元素 */
export interface SessionItem {
  thread_id: string
  title: string
  /** 毫秒时间戳 */
  updated_at: number
}

/** 历史消息 = GET /api/ai/sessions/{id}/messages 的 messages 数组元素 */
export interface HistoryMessage {
  role: "user" | "assistant"
  content: string
  /** 图片公网 url（OSS） */
  images: string[]
  /** 思考链纯文本，空串表示没有 */
  reasoning: string
}

/** 流式事件（后端 routes/chat.py 的 SSE 帧） */
export type ChatStreamEvent =
  | { type: "reasoning-delta"; delta: string }
  | { type: "text-delta"; delta: string }
  | { type: "done"; usage?: Record<string, unknown> | null }
  | { type: "error"; detail: string }

export interface StreamMessageInput {
  threadId: string
  text: string
  /** 已上传到 OSS 的公网 url */
  images: string[]
  thinking: boolean
  search: boolean
  signal?: AbortSignal
}

export const chatApi = {
  /** 会话列表（侧边栏） */
  listSessions: (signal?: AbortSignal) =>
    apiFetch<{ sessions: SessionItem[] }>("/api/ai/sessions", { signal }),

  /** 某个会话的历史消息（切换会话回显） */
  getMessages: (threadId: string, signal?: AbortSignal) =>
    apiFetch<{ messages: HistoryMessage[] }>(
      `/api/ai/sessions/${encodeURIComponent(threadId)}/messages`,
      { signal }
    ),

  /** 删除单个会话（清单 + 对话历史） */
  deleteSession: (threadId: string) =>
    apiFetch<{ ok: boolean }>(`/api/ai/sessions/${encodeURIComponent(threadId)}`, {
      method: "DELETE",
    }),

  /** 批量删除会话 */
  batchDeleteSessions: (threadIds: string[]) =>
    apiFetch<{ ok: boolean; deleted: number }>("/api/ai/sessions/batch-delete", {
      method: "POST",
      body: JSON.stringify({ threadIds }),
    }),

  /**
   * 发起一轮流式对话，按事件顺序 yield。
   *
   * 只发「这一条用户消息」——历史由后端 checkpointer 按 thread_id 维护，
   * 发全量会让 LangGraph 的 messages reducer 重复累积。
   *
   * 非 2xx 抛 ApiError；流开始后的错误由服务端以 `error` 事件下发，调用方自行处理。
   */
  async *streamMessage(input: StreamMessageInput): AsyncGenerator<ChatStreamEvent> {
    const res = await fetch(
      apiUrl(`/api/ai/chat-stream/${encodeURIComponent(input.threadId)}`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          text: input.text,
          images: input.images,
          thinking: input.thinking,
          search: input.search,
        }),
        signal: input.signal,
      }
    )

    if (!res.ok) throw new ApiError(res.status, await readErrorDetail(res))

    for await (const payload of readSseData(res)) {
      yield JSON.parse(payload) as ChatStreamEvent
    }
  },
}
