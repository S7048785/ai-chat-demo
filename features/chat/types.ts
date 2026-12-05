/**
 * 聊天域的响应类型：手写声明，与 Python 后端 Pydantic schema 对齐。
 *
 * 旧实现是从 Hono RPC 客户端用 InferResponseType 推导（单一来源）；
 * 换成 FastAPI 后 TS 看不到后端类型，只能手写。改后端 schema 时同步改这里，
 * 对应关系：
 * - SessionItem    → backend/app/api/schemas/chat.py: SessionItem
 * - HistoryMessage → backend/app/api/schemas/chat.py: HistoryMessage
 *
 * 后续接口变多时，可以让 FastAPI 导出 OpenAPI，用 openapi-typescript 生成
 * types.gen.ts，避免手写漂移。
 */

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
