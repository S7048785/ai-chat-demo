/**
 * 聊天域的共享类型。
 *
 * 消息模型直接用 AI SDK 的 `UIMessage`（后端输出的是标准 UI Message Stream 协议），
 * 不再自定义一套 parts 结构；这里只放「后端响应类型」的 re-export 和前端独有的待发送图片模型。
 */

export type { HistoryMessage, SessionItem } from "@/lib/api"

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
