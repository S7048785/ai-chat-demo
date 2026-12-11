/**
 * 渲染模型的纯函数工具：新建消息、拼 part、累积增量、历史回填。
 *
 * 单独放一个文件是因为它们同时被 hook（流式累积）和组件（历史回填）使用；
 * 放哪一边都会让另一边反向依赖。
 */

import type { HistoryMessage, UiProps } from "@/lib/api"
import type { ChatMessage, ChatPart, ImageAttachment } from "../types"

/** 消息 id：浏览器原生 uuid，和会话 id 用的是同一套 */
export function newMessageId(): string {
  return crypto.randomUUID()
}

/** 文本 + 已上传图片 → user 消息的 parts */
export function userParts(text: string, files: ImageAttachment[]): ChatPart[] {
  const parts: ChatPart[] = []
  if (text) parts.push({ type: "text", text })
  for (const file of files) {
    parts.push({
      type: "file",
      mediaType: file.mediaType,
      filename: file.filename,
      url: file.url,
    })
  }
  return parts
}

/**
 * 往 parts 末尾追加一段增量。
 *
 * 规则与后端的事件顺序一致：「推理可能先到、正文后到」，也可能整轮只有正文。
 * 所以同一类型的增量接着上一段拼；一旦正文开始，就把还挂着 `streaming` 的推理段
 * 收尾——否则折叠块会在回答过程中一直显示「思考中」。
 */
export function appendDelta(parts: ChatPart[], kind: "reasoning" | "text", delta: string): ChatPart[] {
  const next = [...parts]
  const last = next[next.length - 1]

  if (kind === "reasoning") {
    if (last?.type === "reasoning") {
      next[next.length - 1] = { ...last, text: last.text + delta }
    } else {
      next.push({ type: "reasoning", text: delta, state: "streaming" })
    }
    return next
  }

  if (last?.type === "reasoning" && last.state !== "done") {
    next[next.length - 1] = { ...last, state: "done" }
  }
  const tail = next[next.length - 1]
  if (tail?.type === "text") {
    next[next.length - 1] = { ...tail, text: tail.text + delta }
  } else {
    next.push({ type: "text", text: delta })
  }
  return next
}

/** 收尾：所有推理段标记成 done（流结束时调用） */
export function finishParts(parts: ChatPart[]): ChatPart[] {
  return parts.map((part) =>
    part.type === "reasoning" && part.state !== "done" ? { ...part, state: "done" } : part
  )
}

/**
 * 插入一个 A2UI 组件卡片。
 *
 * 和 `appendDelta` 的区别：卡片是**一次性插入**，不是增量拼接，所以不能走同一个函数
 * （那里假设「同类型接着上一段拼」）。
 *
 * 插入前先把还挂 `streaming` 的推理段收尾：卡片出现意味着思考结束、工具已经跑完。
 * `id` 用后端给的工具调用 id，流式重排时 React 才能把状态留在原来的卡片上。
 */
export function appendUiPart(
  parts: ChatPart[],
  ui: { id: string; props: UiProps }
): ChatPart[] {
  return [...finishParts(parts), { type: "ui", id: ui.id, props: ui.props }]
}

/**
 * 历史消息 → 渲染消息。
 *
 * reasoning 必须排在 text 之前，否则折叠块会跑到回答下方；
 * 卡片（`ui`）夹在两者之间：工具是在「思考完、正文前」执行的，
 * 与流式时的顺序一致。
 *
 * id 用 `hist-*`：历史上没有服务端消息 id（后端只回显内容），
 * 这一批只用于展示，不参与"重试/编辑某条消息"那种需要真 id 的操作。
 */
export function historyToChat(message: HistoryMessage, index: number): ChatMessage {
  return {
    id: `hist-${index}`,
    role: message.role,
    usage: message.usage ?? null,
    parts: [
      ...(message.reasoning
        ? [{ type: "reasoning" as const, text: message.reasoning, state: "done" as const }]
        : []),
      ...(message.ui ?? []).map((item) => ({ type: "ui" as const, id: item.id, props: item.props })),
      ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
      ...(message.images ?? []).map((url) => ({
        type: "file" as const,
        mediaType: "image/png",
        filename: "image",
        url,
      })),
    ],
  }
}
