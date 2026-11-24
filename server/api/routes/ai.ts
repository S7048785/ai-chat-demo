import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"

import { chatSchema } from "@/server/api/schemas/ai"
import { AiService } from "@/server/api/services/ai"
import { SessionStore } from "@/server/api/services/session-store"
import { toUIMessageStream } from "@ai-sdk/langchain"
import { createUIMessageStreamResponse } from "ai"

/**
 * AI 相关的路由（挂载在 /api/ai 下）。
 *
 * 路由层职责：接请求 → 校验 → 调 service → 返回。
 * 不在这里写业务逻辑。
 */
/**
 * AI 相关的路由（挂载在 /api/ai 下）。
 *
 * 路由层职责：接请求 → 校验 → 调 service → 返回。
 * 不在这里写业务逻辑。
 *
 * 注意：为了 Hono RPC 类型推导，路由必须用链式写法（get/post 返回值
 * 携带 Schema，分步调用会丢弃返回值导致 RPC 类型为空）。
 */

/** 首句截断作为会话标题：去掉换行，超长截断 */
const toTitle = (text: string) => {
  const oneLine = text.replace(/\s+/g, " ").trim()
  return oneLine.length > 30 ? `${oneLine.slice(0, 30)}…` : oneLine
}

export const aiRoutes = new Hono()
  .post("/chat/:threadId", zValidator("json", chatSchema), async (c) => {
    // c.req.valid("json") 返回已校验、带类型推导的数据；threadId 从路径参数取
    const body = c.req.valid("json")
    const threadId = c.req.param("threadId")
    const result = await AiService.chat(body, threadId)
    return c.json(result)
  })
  /**
   * GET /api/ai/sessions —— 会话列表（侧边栏用）。
   * 从 SQLite 读会话清单，按更新时间倒序。
   */
  .get("/sessions", (c) => {
    return c.json({ sessions: SessionStore.list() })
  })
  /**
   * GET /api/ai/sessions/:threadId/messages —— 读某个会话的历史消息（切换回显用）。
   * 从 Redis checkpointer 读最新 checkpoint 的 messages。
   */
  .get("/sessions/:threadId/messages", async (c) => {
    const threadId = c.req.param("threadId")
    const messages = await AiService.getHistory(threadId)
    return c.json({ messages })
  })
  /**
   * DELETE /api/ai/sessions/:threadId —— 删除某个会话。
   *
   * 同时清理两层存储：
   * - SQLite 会话清单（SessionStore.delete）
   * - Redis 对话历史 checkpoint（AiService.deleteSession）
   */
  .delete("/sessions/:threadId", async (c) => {
    const threadId = c.req.param("threadId")
    SessionStore.delete(threadId)
    await AiService.deleteSession(threadId)
    return c.json({ ok: true })
  })
  /**
   * POST /api/ai/chat-stream/:threadId —— AI SDK 协议的流式对话端点。
   *
   * 契约与 /chat 一致：只接收 { text, img_url }（最新一句），thread_id 走路径参数，
   * 不接收全量 messages，历史由 checkpointer 按 thread_id 维护。
   *
   * thread_id 由客户端生成并传入，服务端直接使用。
   * 同时把会话写入 SQLite 清单（新会话：标题=首句截断；已有会话：刷新更新时间）。
   *
   * 桥接链路：
   * - AiService.streamChat：构造多模态消息 → agent.stream（带 thread_id）
   * - toUIMessageStream：LangChain 流 → AI SDK 的 UI Message Stream
   */
  .post("/chat-stream/:threadId", zValidator("json", chatSchema), async (c) => {
    const body = c.req.valid("json")
    const threadId = c.req.param("threadId")

    const stream = await AiService.streamChat(body, threadId)

    // 写入/更新会话清单：新会话（清单里还没有）用首句作标题，已有会话刷新 updated_at
    const isNew = !SessionStore.has(threadId)
    SessionStore.upsert(threadId, isNew ? toTitle(body.text) : "")

    return createUIMessageStreamResponse({
      stream: toUIMessageStream(stream),
    })
  })
