import { z } from "zod"
import type { UIMessage } from "ai"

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

/**
 * 单个 UIMessage 的「形状」粗校验。
 *
 * 为什么不用 AI SDK 的 safeValidateUIMessages：它是异步的，而 zValidator 的
 * 校验是同步的；真正需要精确校验的地方在 toBaseMessages 内部
 * （convertToModelMessages 遇到非法 part 会直接抛错）。
 *
 * 为什么不逐 part 展开成 zod object：part 类型太多（text / file / reasoning /
 * tool-* / data-* / source-*），手写枚举会随 AI SDK 升级频繁失效，
 * 挡住「压根不是消息结构」的输入就够了。
 */
const uiMessageSchema = z.custom<UIMessage>(
  (value) => {
    if (typeof value !== "object" || value === null) return false
    const message = value as Partial<UIMessage>
    return (
      typeof message.id === "string" &&
      (message.role === "user" || message.role === "assistant" || message.role === "system") &&
      Array.isArray(message.parts) &&
      message.parts.every(
        (part) => typeof part === "object" && part !== null && typeof part.type === "string"
      )
    )
  },
  { error: "不是合法的 UIMessage（需要 string id、合法 role 与 parts 数组）" }
)

/**
 * POST /ai/chat-stream/:threadId 请求体：AI SDK 协议的 UIMessage 数组。
 *
 * 契约细节（重要，改前先读 docs/ai-chat-contract.md）：
 * - 前端只放「最后一条 user 消息」进来，历史仍由 checkpointer 按 thread_id 维护。
 * - 不要改成发全量 messages：toBaseMessages 不保留 UIMessage.id，
 *   LangGraph 的 messages reducer 会把每条都当新消息追加，历史会重复累积。
 */
export const chatStreamSchema = z.object({
  messages: z.array(uiMessageSchema).min(1, "messages 不能为空"),
  /**
   * 本轮是否开启模型思考（深度思考）。
   * 不传默认 true —— 与接入 middleware 前的行为一致，老调用方不受影响。
   * 关闭后没有 reasoning 数据，前端思考块不会渲染，代价是每轮少约 40% 延迟。
   */
  thinking: z.boolean().default(true),
  /**
   * 本轮是否开启联网搜索。
   * 不传默认 true —— 保持接入前的行为（一直联网）。
   * 关闭后 prompt_tokens 从约 7000 掉到约 49，模型只凭训练数据作答，不会带 [n] 引用。
   */
  search: z.boolean().default(true),
})

/** 由 chatStreamSchema 推导出的 TypeScript 类型，service 层直接使用 */
export type ChatStreamRequest = z.infer<typeof chatStreamSchema>

/**
 * POST /ai/sessions/batch-delete 请求体：批量删除会话。
 * 至少一个 threadId，避免空数组打一次无意义的请求。
 */
export const batchDeleteSessionsSchema = z.object({
  threadIds: z.array(z.string().min(1)).min(1, "threadIds 不能为空"),
})

/** 由 batchDeleteSessionsSchema 推导出的 TypeScript 类型，service 层直接使用 */
export type BatchDeleteSessionsRequest = z.infer<typeof batchDeleteSessionsSchema>
