import type { InferResponseType } from "hono/client"
import type { client } from "@/lib/api-client"

/**
 * 会话类型从 Hono RPC 客户端自动推导，与后端返回结构保持单一来源，
 * 不再手写重复 interface。
 */

/** 侧边栏会话列表项 = GET /api/ai/sessions 返回的 sessions 数组元素 */
export type SessionItem = InferResponseType<
  (typeof client)["api"]["ai"]["sessions"]["$get"]
>["sessions"][number]

/** 会话历史消息 = GET /api/ai/sessions/:id/messages 返回的 messages 数组元素 */
export type HistoryMessage = InferResponseType<
  (typeof client)["api"]["ai"]["sessions"][":threadId"]["messages"]["$get"]
>["messages"][number]
