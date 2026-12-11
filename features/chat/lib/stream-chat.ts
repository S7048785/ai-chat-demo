/**
 * 流式对话客户端（手写，不用任何 SDK）。
 *
 * 协议是自定义的极简 SSE 事件，与后端 `app/ai/stream.py` 一一对应：
 *
 * ```
 * {"type": "reasoning-delta", "delta": "…"}      思考链增量
 * {"type": "text-delta",      "delta": "…"}      正文增量
 * {"type": "ui-render",       "payload": {…}}    A2UI 组件（payload 里带 component 判别字段）
 * {"type": "done",            "usage": {…}|null} 本轮成功结束
 * {"type": "error",           "detail": "…"}     本轮失败
 * ```
 *
 * `ui-render` 的 payload 类型来自后端 OpenAPI 生成物（`UiProps`），
 * 所以字段改了前端会直接类型报错，不用手抄一份。
 *
 * 为什么不用生成的 SDK：这是 SSE，OpenAPI 的 JSON 契约表达不了（后端也把它
 * `include_in_schema=False` 排除了）。所以这一个请求是**整个前端唯一手写的请求**，
 * 其它 REST 端点仍然走 Hey API 生成物。
 */

import { ApiError, apiUrl, detailOf, type TokenUsage, type UiProps } from "@/lib/api"
import { readSseData } from "./sse"

export type ChatStreamEvent =
  | { type: "reasoning-delta"; delta: string }
  | { type: "text-delta"; delta: string }
  | { type: "ui-render"; id: string; props: UiProps }
  | { type: "done"; usage: TokenUsage | null }
  | { type: "error"; detail: string }

export interface StreamChatParams {
  threadId: string
  text: string
  /** 已上传的图片公网 url（OSS） */
  images: string[]
  thinking: boolean
  search: boolean
  signal: AbortSignal
  onEvent: (event: ChatStreamEvent) => void
}

/**
 * 发起一轮对话并逐条回调事件；正常返回表示收到了 `done`。
 *
 * 抛错只有三种情况，都是**传输层**问题，跟业务失败要分开：
 * - 非 2xx（400 内容为空、5xx 等）→ `ApiError`，detail 是后端给的文案
 * - 响应没有可读的流
 * - 流断了却没收到 `done` / `error` → 回答可能写了一半，必须让调用方知道
 *
 * 业务失败（后端发 `error` 帧）不抛错，作为一个事件交给调用方处理。
 */
export async function streamChat({
  threadId,
  text,
  images,
  thinking,
  search,
  signal,
  onEvent,
}: StreamChatParams): Promise<void> {
  const response = await fetch(apiUrl(`/api/ai/chat-stream/${encodeURIComponent(threadId)}`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ text, images, thinking, search }),
    signal,
  })

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    throw new ApiError(response.status, detailOf(body, response.status))
  }
  if (!response.body) {
    throw new ApiError(502, "响应没有可读的流")
  }

  let settled = false
  for await (const raw of readSseData(response.body)) {
    const event = parseEvent(raw)
    // 未知帧直接忽略：以后后端加事件类型，旧前端不会因此崩掉
    if (!event) continue

    onEvent(event)
    if (event.type === "done" || event.type === "error") {
      settled = true
      break
    }
  }

  if (!settled) {
    throw new ApiError(502, "连接中断，回答可能不完整")
  }
}

/**
 * 帧 → 事件。协议是自己定的、只有五种，手写守卫比引一套 schema 更划算；
 * 但也正因为它自己定，字段校验必须写在这儿，否则前端会被脏数据带着崩。
 */
function parseEvent(raw: string): ChatStreamEvent | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null

  const { type } = value as { type?: unknown }
  if (type === "reasoning-delta" || type === "text-delta") {
    const { delta } = value as { delta?: unknown }
    if (typeof delta !== "string") return null
    return { type, delta }
  }
  if (type === "ui-render") {
    const { id, payload } = value as { id?: unknown; payload?: unknown }
    if (!isUiProps(payload)) return null
    // id 只用于列表 key：缺了不阻断渲染，兜一个本地 id
    return { type, id: typeof id === "string" && id ? id : crypto.randomUUID(), props: payload }
  }
  if (type === "done") {
    const { usage } = value as { usage?: unknown }
    return {
      type: "done",
      usage: typeof usage === "object" && usage !== null ? (usage as TokenUsage) : null,
    }
  }
  if (type === "error") {
    const { detail } = value as { detail?: unknown }
    return { type: "error", detail: typeof detail === "string" ? detail : "对话失败，请重试" }
  }
  return null
}

/**
 * 这里只校验「像不像一个组件 props」：必须是对象且带字符串 `component`。
 *
 * **不在这里判断组件认不认识** —— 那是渲染层的事（不认识的组件渲染成空）。
 * 否则新增组件要同时改协议解析和渲染器，两处容易漏一处。
 */
function isUiProps(value: unknown): value is UiProps {
  if (typeof value !== "object" || value === null) return false
  const { component } = value as { component?: unknown }
  return typeof component === "string" && component.length > 0
}
