/**
 * 聊天域的类型：手写声明，与 Python 后端 Pydantic schema 对齐。
 *
 * 旧实现是从 Hono RPC 客户端用 InferResponseType 推导（单一来源）；
 * 换成 FastAPI 后 TS 看不到后端类型，只能手写。改后端 schema 时同步改这里，
 * 对应关系：
 * - SessionItem    → backend/app/api/schemas/chat.py: SessionItem
 * - HistoryMessage → backend/app/api/schemas/chat.py: HistoryMessage
 * - ChatMessage    → 前端本地模型（后端不返回，由流式事件拼出来）
 *
 * 后续接口变多时，可以让 FastAPI 导出 OpenAPI，用 openapi-typescript 生成
 * types.gen.ts，避免手写漂移。
 */

import type { FileUIPart } from "ai"

/** 侧边栏会话列表项 = GET /api/ai/sessions 返回的 sessions 数组元素 */
export interface SessionItem {
  thread_id: string
  title: string
  /** 毫秒时间戳 */
  updated_at: number
}

/** 会话历史消息 = GET /api/ai/sessions/:threadId/messages 返回的 messages 数组元素 */
export interface HistoryMessage {
  role: "user" | "assistant"
  content: string
  /** 图片公网 url（OSS） */
  images: string[]
  /** 思考链纯文本；空串表示没有 */
  reasoning: string
}

/**
 * 消息 part。沿用 AI SDK 的 part 形状只为让渲染层（message-list）保持原样，
 * 但**不再由 AI SDK 生成**——现在是手写流式解析逐块拼出来的（见 lib/stream-chat.ts）。
 */
export interface TextPart {
  type: "text"
  text: string
}

export interface ReasoningPart {
  type: "reasoning"
  text: string
  /** 缺省 = 还在流；done = 这段思考已结束（组件据此收起折叠块） */
  state?: "streaming" | "done"
}

/** 图片等附件：直接复用 AI SDK 的 FileUIPart，字段（mediaType/url/filename）刚好够用 */
export type ChatPart = TextPart | ReasoningPart | FileUIPart

/** 前端渲染用的消息模型（后端只存历史，不返回这个结构） */
export interface ChatMessage {
  id: string
  role: "user" | "assistant"
  parts: ChatPart[]
}
