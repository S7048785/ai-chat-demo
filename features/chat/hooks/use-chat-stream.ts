"use client"

/**
 * 一轮对话的状态机（手写流式协议的消费端）。
 *
 * 与后端 `ChatService.stream_chat` 的语义事件一一对应：收到 `reasoning-delta`
 * 就往当前 assistant 消息的推理段追加，收到 `text-delta` 就往正文追加，
 * `done` 收尾，`error` 变成页面上的错误条。
 *
 * 消息怎么进列表：发送时**先乐观插入** user 消息 + 一个空的 assistant 消息，
 * 后者由增量不断填充。`MessageList` 看到"assistant 但没有可见内容"就会显示
 * 「正在生成」占位，所以不需要额外的 waiting 消息。
 *
 * 会话记忆在后端：这里只发本轮这一条 user 消息，历史由 checkpointer 续上。
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { ApiError } from "@/lib/api"
import { appendDelta, appendUiPart, finishParts, newMessageId, userParts } from "../lib/chat-message"
import { streamChat } from "../lib/stream-chat"
import { useModelOptionsStore } from "../stores/model-options-store"
import type { ChatMessage, ImageAttachment } from "../types"

export type ChatStatus = "ready" | "submitted" | "streaming" | "error"

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

export function useChatStream(threadId: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<ChatStatus>("ready")
  const [error, setError] = useState<Error | null>(null)

  // 同一时刻只允许一轮：并发点发送会让增量追加到同一条消息上
  const busyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // 切会话 / 卸载时掐断在飞的请求，避免后端白跑一轮还往 checkpointer 写
      abortRef.current?.abort()
    }
  }, [])

  /** 用服务端历史覆盖列表（切换会话回显） */
  const setHistory = useCallback((history: ChatMessage[]) => setMessages(history), [])

  const send = useCallback(
    async (text: string, files: ImageAttachment[]) => {
      if (busyRef.current) return
      busyRef.current = true
      setError(null)
      setStatus("submitted")

      const assistantId = newMessageId()
      setMessages((prev) => [
        ...prev,
        { id: newMessageId(), role: "user", parts: userParts(text, files) },
        { id: assistantId, role: "assistant", parts: [] },
      ])

      const controller = new AbortController()
      abortRef.current = controller

      // 开关在发送瞬间取值：store 可能在 hook 创建之后才变
      const { thinking, search } = useModelOptionsStore.getState()

      const patchAssistant = (update: (parts: ChatMessage["parts"]) => ChatMessage["parts"]) => {
        setMessages((prev) =>
          prev.map((message) =>
            message.id === assistantId ? { ...message, parts: update(message.parts) } : message
          )
        )
      }

      try {
        await streamChat({
          threadId,
          text,
          images: files.map((file) => file.url),
          thinking,
          search,
          signal: controller.signal,
          onEvent(event) {
            if (!mountedRef.current) return

            if (event.type === "reasoning-delta" || event.type === "text-delta") {
              setStatus("streaming")
              patchAssistant((parts) =>
                appendDelta(parts, event.type === "reasoning-delta" ? "reasoning" : "text", event.delta)
              )
              return
            }

            // 工具执行完的 A2UI 组件：一次性插入，不走增量拼接
            if (event.type === "ui-render") {
              setStatus("streaming")
              patchAssistant((parts) => appendUiPart(parts, { id: event.id, props: event.props }))
              return
            }

            // done / error 都是终态：推理段统一收尾，避免折叠块一直转圈
            patchAssistant(finishParts)

            if (event.type === "error") {
              setError(new Error(event.detail))
              setStatus("error")
              return
            }

            // 用量只在这一轮结束时才拿得到，挂到这条 assistant 消息上
            setMessages((prev) =>
              prev.map((message) =>
                message.id === assistantId ? { ...message, usage: event.usage } : message
              )
            )
            setStatus("ready")
          },
        })
      } catch (err) {
        if (!mountedRef.current) return

        if (isAbort(err)) {
          // 主动中断：已收到的内容留着，状态回 ready
          patchAssistant(finishParts)
          setStatus("ready")
        } else {
          setError(err instanceof Error ? err : new ApiError(500, "对话失败"))
          setStatus("error")
        }
      } finally {
        busyRef.current = false
        abortRef.current = null
        if (mountedRef.current) {
          // 一条字都没出来的 assistant 空气泡没有保留价值（失败 / 立即中断）
          setMessages((prev) =>
            prev.filter((message) => message.id !== assistantId || message.parts.length > 0)
          )
        }
      }
    },
    [threadId]
  )

  return { messages, status, error, send, setHistory }
}
