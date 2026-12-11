/**
 * 聊天域的共享类型。
 *
 * 分三层，别混：
 * - **线上协议**：AG-UI 的 `Message`（`@ag-ui/client`），推理是独立的一条消息；
 * - **渲染模型**：本文件的 `ChatMessage` / `ChatPart`，一条消息里同时有
 *   reasoning / text / file 三种 part —— `MessageList` 按这个渲染；
 * - **后端契约**：`HistoryMessage` / `SessionItem`，由 OpenAPI 生成，这里只 re-export。
 *
 * 前两层之间的转换是纯函数，在 `lib/agui-messages.ts`，协议变动只改那一处。
 */

import type { HistoryMessage, SessionItem, TokenUsage, UiPart, UiProps } from "@/lib/api"

export type { HistoryMessage, SessionItem, TokenUsage, UiPart, UiProps }

/** 正文 */
export interface ChatTextPart {
  type: "text"
  text: string
}

/**
 * 思考链。`state` 缺省按「已写完」处理：
 * 只有最后一条 assistant 消息在流式期间会被标成 `streaming`（折叠块里显示「思考中」）。
 */
export interface ChatReasoningPart {
  type: "reasoning"
  text: string
  state?: "streaming" | "done"
}

/** 图片：历史与发送都用 OSS 公网 url，不是 base64 */
export interface ChatImagePart {
  type: "file"
  mediaType: string
  filename?: string
  url: string
}

/**
 * A2UI 组件卡片。
 *
 * `props` 的类型来自后端 OpenAPI 生成物（`UiProps`），组件标识在 `props.component` 里
 * —— 用判别字段而不是在外层再挂一个 `component`，避免两处说法不一致。
 *
 * `id` 是工具调用 id，直接当 React key 用：流式时 parts 会重排，用数组下标会让
 * React 把组件状态错位到相邻卡片上。
 */
export interface ChatUiPart {
  type: "ui"
  id: string
  props: UiProps
}

export type ChatPart = ChatTextPart | ChatReasoningPart | ChatImagePart | ChatUiPart

export interface ChatMessage {
  id: string
  role: "user" | "assistant" | "system"
  parts: ChatPart[]
  /** 本轮 token 用量（只有 assistant 消息有；流式结束后才到） */
  usage?: TokenUsage | null
}

/**
 * 一条可发送的图片附件（已上传完成、拿到公网 url）。
 *
 * 不带 `type: "file"`：那是渲染模型的事，发送侧只需要 url 与类型，
 * 让上传 hook 不必知道渲染层的 part 结构。
 */
export interface ImageAttachment {
  url: string
  mediaType: string
  filename?: string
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
