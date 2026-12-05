/**
 * 聊天域的渲染模型。
 *
 * 分工：
 * - **响应类型**（SessionItem / HistoryMessage）属于 API 层，定义在 `lib/api/chat.ts`，
 *   与后端 `backend/app/api/schemas/chat.py` 一一对应；这里 re-export，组件仍从 `../types` 引入。
 * - **渲染模型**（ChatMessage / ChatPart）只在前端用，后端不返回这个结构。
 *
 * 旧实现用 Hono RPC 的 InferResponseType 自动推导；换成 FastAPI 后只能手写，
 * 改后端 schema 必须同步改 `lib/api/chat.ts`。
 */

import type { FileUIPart } from "ai"

export type { HistoryMessage, SessionItem } from "@/lib/api"

/**
 * 消息 part。沿用 AI SDK 的 part 形状只为让渲染层（message-list）保持原样，
 * 但**不再由 AI SDK 生成**——现在是 `api.chat.streamMessage()` 逐事件拼出来的。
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

/** 待发送图片的上传状态 */
export type PendingImageStatus = "uploading" | "ready" | "failed"

/**
 * 待发送图片。
 *
 * 定义在 types 而不是上传 hook 里：输入框（展示壳）要渲染缩略图与状态，
 * 不应为了拿类型去依赖带逻辑的 hook。
 */
export interface PendingImage {
  id: string
  /** 本地预览地址（object URL）：选完立刻显示，不等上传结果 */
  previewUrl: string
  mediaType: string
  filename: string
  status: PendingImageStatus
  /** 上传成功后的公网地址；未成功时为 null */
  url: string | null
  /** 失败原因（后端 detail 或网络错误） */
  error?: string
}
