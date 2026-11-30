import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"

import { batchDeleteSessionsSchema, chatSchema, chatStreamSchema } from "@/server/api/schemas/ai"
import { AiService } from "@/server/api/services/ai"
import { SessionStore } from "@/server/api/services/session-store"
import { tapStream } from "@/server/api/utils/stream"
import { toUIMessageStream } from "@ai-sdk/langchain"
import { createUIMessageStreamResponse } from "ai"

/** 首句截断作为会话标题：去掉换行，超长截断 */
const toTitle = (text: string) => {
  const oneLine = text.replace(/\s+/g, " ").trim()
  return oneLine.length > 30 ? `${oneLine.slice(0, 30)}…` : oneLine
}

/** 流式调试日志开关：.env 里加 DEBUG_STREAM=1 打开，不改代码 */
const DEBUG_STREAM = process.env.DEBUG_STREAM === "1"

/**
 * 把 LangGraph 的一块原始输出压成一行可读日志。
 *
 * streamMode 传数组时，每块形如 [namespace, "messages", [AIMessageChunk, metadata]]，
 * 其中 text 增量在 chunk.content，用量在 chunk.usage_metadata（最后一块才有）。
 * 其他模式（values 等）直接 JSON 截断兜底。
 */
const describeChunk = (event: unknown): string => {
  const arr = Array.isArray(event) ? event : []
  const mode = String(arr.length === 3 ? arr[1] : arr[0])
  const data = arr.length === 3 ? arr[2] : arr[1]

  // "messages" 模式：data 是 [AIMessageChunk, metadata]
  const chunk = (Array.isArray(data) ? data[0] : data) as {
    content?: unknown
    usage_metadata?: unknown
  } | null

  if (mode === "messages" && chunk && typeof chunk === "object") {
    const text = typeof chunk.content === "string" ? chunk.content : JSON.stringify(chunk.content)
    const usage = chunk.usage_metadata ? ` usage=${JSON.stringify(chunk.usage_metadata)}` : ""
    return `text=${JSON.stringify(text)}${usage}`
  }

  return JSON.stringify(data)?.slice(0, 200) ?? "?"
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
   * POST /api/ai/sessions/batch-delete —— 批量删除会话（侧边栏「批量管理」用）。
   *
   * 与单条删除做同样的两件事，只是一次请求处理多条：
   * - SQLite 会话清单（SessionStore.deleteMany，一条 IN 语句）
   * - SQLite 对话历史 checkpoint（AiService.deleteSessions，串行删）
   *
   * 用 POST 而不是带 body 的 DELETE：hc 客户端对 DELETE body 支持不直观，
   * 且这里本质是「提交一批删除指令」，POST 语义更稳。
   */
  .post("/sessions/batch-delete", zValidator("json", batchDeleteSessionsSchema), async (c) => {
    const { threadIds } = c.req.valid("json")
    SessionStore.deleteMany(threadIds)
    await AiService.deleteSessions(threadIds)
    return c.json({ ok: true, deleted: threadIds.length })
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

    // 调试：DEBUG_STREAM=1 时把每个原始 chunk 打出来。
    // 插在 toUIMessageStream 之前 → 看到的是模型原始输出（含 usage），不是转换后的 UI chunk。
    const source = DEBUG_STREAM ? stream.pipeThrough(tapStream("chunk", describeChunk)) : stream

    return createUIMessageStreamResponse({
      // 思考内容不需要在这里搬运：模型用 ChatDeepSeek（model_provider = "deepseek"），
      // 它的 chunk 会被 core 的 deepseek 翻译器翻成 reasoning 内容块，
      // 适配器直接就能产出 reasoning-delta。详见 docs/ai-reasoning.md。
      stream: toUIMessageStream(source),
    })
  })
