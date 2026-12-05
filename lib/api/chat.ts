/**
 * 聊天域端点。业务代码只调这些具名方法，路径与请求体只在这里出现。
 *
 * 契约与后端 `backend/app/api/schemas/chat.py` 一一对应，改一侧要同步另一侧。
 *
 * 注意：流式对话**不在这里**。它走 AI SDK 的 UI Message Stream 协议，
 * 由 `chat-workspace` 的 `DefaultChatTransport` 直接请求，客户端解析交给 `useChat`。
 */

import { apiFetch } from "./client"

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
}
