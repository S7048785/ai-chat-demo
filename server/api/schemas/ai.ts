import { z } from "zod"

/**
 * AI 相关接口的 zod 校验 schema。
 *
 * 独立成文件的原因：
 * 1. 路由层只管"接请求 + 校验 + 返回"，schema 不该堆在路由里。
 * 2. 方便复用（例如 service 内部二次校验、写测试时直接引用）。
 */

/** POST /ai/chat 请求体：图文对话（文本 + 可选图片 URL + 会话 ID） */
export const chatSchema = z.object({
  text: z.string().min(1),
  // 可选图片 URL：纯文本对话可不传，默认 null
  img_url: z.string().nullable().default(null),
  /**
   * 会话 ID（短期记忆的隔离键）。
   * checkpointer 按 thread_id 区分不同会话：相同 thread_id 会续上历史，
   * 不同则各自独立。由客户端生成并传入。
   */
  thread_id: z.string().min(1),
})

/** 由 chatSchema 推导出的 TypeScript 类型，service 层直接使用 */
export type ChatRequest = z.infer<typeof chatSchema>
