import { z } from "zod"

/**
 * AI 相关接口的 zod 校验 schema。
 *
 * 独立成文件的原因：
 * 1. 路由层只管"接请求 + 校验 + 返回"，schema 不该堆在路由里。
 * 2. 方便复用（例如 service 内部二次校验、写测试时直接引用）。
 */

/**
 * POST /ai/chat/:threadId 请求体：图文对话（文本 + 可选图片 URL）。
 * 会话 ID（thread_id）改为路径参数，不放在 body 里。
 */
export const chatSchema = z.object({
  text: z.string().min(1),
  // 可选图片 URL：纯文本对话可不传，默认 null
  img_url: z.string().nullable().default(null),
})

/** 由 chatSchema 推导出的 TypeScript 类型，service 层直接使用 */
export type ChatRequest = z.infer<typeof chatSchema>
