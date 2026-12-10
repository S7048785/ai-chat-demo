/**
 * AG-UI 消息 ↔ 渲染消息的转换。
 *
 * 线上协议是 AG-UI（`Message[]`，推理是独立的一条 message），
 * 而 `MessageList` 的渲染模型是本地的 `ChatMessage`（一条消息里同时有
 * reasoning / text / file 三种 part）。所以这里做一层纯函数转换：
 *
 * - **发**：`toAguiUserMessage` —— 文本 + 已上传图片 → `UserMessage`
 * - **收**：`toRenderMessages` —— `agent.messages` → `ChatMessage[]`
 *
 * 为什么保留 parts 结构的渲染模型：AG-UI 把推理当独立消息，而 `MessageList`
 * 要的是「一条消息里 reasoning 在 text 之前」。两者之间的折叠就是本文件的职责，
 * 渲染层不用知道 AG-UI 的消息切分方式。
 */

import type { Message, UserMessage } from "@ag-ui/client"
import type {
  ChatMessage,
  ChatPart,
  ChatReasoningPart,
  ImageAttachment,
} from "../types"

/** AG-UI 要求每条消息有 id，用浏览器原生的 uuid 生成器。 */
export function newMessageId(): string {
  return crypto.randomUUID()
}

/**
 * 用户输入 → AG-UI `UserMessage`。
 *
 * 纯文本时 `content` 直接给字符串（跟后端 `build_human_message` 的取舍一致：
 * 纯文本更好读，也少一层数组）；带图时才用 part 数组，图片走 `source.type = "url"`
 * —— 前端拿到的是 OSS 公网地址，不是 base64。
 */
export function toAguiUserMessage(text: string, files: ImageAttachment[]): UserMessage {
  const id = newMessageId()
  if (files.length === 0) {
    return { id, role: "user", content: text }
  }

  const content: Exclude<UserMessage["content"], string> = []
  if (text) content.push({ type: "text", text })
  for (const file of files) {
    content.push({
      type: "image",
      source: { type: "url", value: file.url, mimeType: file.mediaType },
    })
  }
  return { id, role: "user", content }
}

/** 为什么一条渲染消息的推理段还在写：见下方的 `openReasoning`。 */
type RenderOptions = {
  /** 本轮还在流式输出：最后一条消息的推理段标记成 running */
  streaming?: boolean
}

/**
 * `agent.messages` → `MessageList` 要的 `ChatMessage[]`。
 *
 * 两个关键点：
 *
 * 1. **推理要并到它后面那条 assistant 消息里**。AG-UI 把 reasoning 当独立消息，
 *    渲染模型要求它是 assistant 消息的第一个 part（否则折叠块会跑到回答下方）。
 *    所以这里按「推理先到、正文后到」的顺序缓冲，遇到 assistant 时一起吐出。
 *
 * 2. **id 取本组第一条消息的 id**。流式期间只有推理消息时，这一组用推理 id；
 *    正文消息到达后如果改用 assistant id，React key 会变、整条消息重挂载，
 *    折叠块会闪一下。所以优先用推理 id，没有推理才用 assistant id。
 */
export function toRenderMessages(
  messages: readonly Message[],
  { streaming = false }: RenderOptions = {}
): ChatMessage[] {
  const out: ChatMessage[] = []
  // 与 out 下标对齐：这条消息的推理段后面还没有正文（推理还在写）
  const openReasoning: boolean[] = []
  let reasoningText: string[] = []
  let reasoningId: string | undefined

  const takeReasoning = (): ChatReasoningPart[] => {
    const parts: ChatReasoningPart[] = reasoningText.map((text) => ({
      type: "reasoning",
      text,
      state: "done",
    }))
    reasoningText = []
    reasoningId = undefined
    return parts
  }

  for (const message of messages) {
    if (message.role === "reasoning") {
      reasoningText.push(message.content ?? "")
      reasoningId ??= message.id
      continue
    }

    if (message.role === "user") {
      out.push({ id: message.id, role: "user", parts: userParts(message) })
      openReasoning.push(false)
      continue
    }

    if (message.role === "assistant") {
      out.push({
        id: reasoningId ?? message.id,
        role: "assistant",
        parts: [
          ...takeReasoning(),
          ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
        ],
      })
      openReasoning.push(false)
      continue
    }

    // tool / system / developer / activity：当前场景不用，跳过
  }

  // 只剩推理、正文还没开始：单独成一条 assistant 消息，避免这段内容消失
  if (reasoningText.length > 0) {
    out.push({ id: reasoningId as string, role: "assistant", parts: takeReasoning() })
    openReasoning.push(true)
  }

  if (!streaming) return out

  // 只有「推理还在写」的那条要 running；已经接上正文的推理段算写完
  const last = out.length - 1
  if (last >= 0 && openReasoning[last]) {
    out[last] = {
      ...out[last],
      parts: out[last].parts.map((part) =>
        part.type === "reasoning" ? { ...part, state: "streaming" as const } : part
      ),
    }
  }
  return out
}

/** `UserMessage.content` → text / file 两种 part（图片按 file part 渲染）。 */
function userParts(message: UserMessage): ChatPart[] {
  const content = message.content
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : []
  }

  const parts: ChatPart[] = []
  for (const part of content) {
    if (part.type === "text") {
      if (part.text) parts.push({ type: "text", text: part.text })
    } else if (part.type === "image" && part.source.type === "url") {
      parts.push({
        type: "file",
        mediaType: part.source.mimeType ?? "image/png",
        filename: "image",
        url: part.source.value,
      })
    }
  }
  return parts
}
