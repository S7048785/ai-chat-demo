import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"

import { chatSchema, chatStreamSchema } from "@/server/api/schemas/ai"
import { AiService } from "@/server/api/services/ai"
import { SessionStore } from "@/server/api/services/session-store"
import { toUIMessageStream } from "@ai-sdk/langchain"
import { createUIMessageStreamResponse } from "ai"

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
   * 从 SQLite checkpointer 读最新 checkpoint 的 messages。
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
   * - SQLite 对话历史 checkpoint（AiService.deleteSession）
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
   * 入参是 AI SDK 的 UIMessage 数组（前端只放最后一条 user 消息，
   * 历史由 checkpointer 按 thread_id 维护，不要改成发全量）。
   *
   * 桥接链路：
   * - AiService.streamChat：toBaseMessages 转 LangChain 消息 → agent.stream（带 thread_id）
   * - toUIMessageStream：LangChain 流 → AI SDK 的 UI Message Stream
   */
  .post("/chat-stream/:threadId", zValidator("json", chatStreamSchema), async (c) => {
    const body = c.req.valid("json")
    const threadId = c.req.param("threadId")

    const stream = await AiService.streamChat(body, threadId)

    // 写入/更新会话清单：新会话（清单里还没有）用首句作标题，已有会话刷新 updated_at。
    // 纯图片消息没有文本，标题兜底成 "[图片]"。
    const isNew = !SessionStore.has(threadId)
    SessionStore.upsert(
      threadId,
      isNew ? toTitle(AiService.getUserText(body.messages) || "[图片]") : ""
    )

    return createUIMessageStreamResponse({
      stream: toUIMessageStream(stream),
    })
  })
