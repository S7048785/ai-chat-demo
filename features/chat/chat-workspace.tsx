"use client"

import { useCallback, useEffect, useMemo, useRef } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type UIMessage } from "ai"
import { MessageList } from "@/features/chat/message-list"
import { ChatInput } from "@/features/chat/chat-input"
import { client } from "@/features/chat/client"
import { useSessionsStore } from "@/features/chat/sessions-store"

/**
 * 聊天主体（不含侧边栏）：状态 + 数据流编排。
 *
 * 侧边栏已上移到 app/chat/layout.tsx，本组件只负责聊天区（消息 + 输入）。
 * 会话列表相关（拉取/删除）通过 zustand store 共享。
 *
 * threadId 由父组件从 URL 派生并通过 props 传入；首次发消息时若还没有 id，
 * 通过 onThreadIdChange 回调生成新 id 并交给父组件跳转路由。
 */
export function ChatWorkspace({
  threadId,
  onThreadIdChange,
}: {
  threadId: string | null
  onThreadIdChange: (id: string) => void
}) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  const { messages, sendMessage, status, setMessages } = useChat({
    // transport 依赖 threadId 重建；入口页 threadId 为 null 时用空串占位，
    // 实际发送前会先经 onThreadIdChange 生成真实 id 并跳转，不会用占位串发请求。
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: `/api/ai/chat-stream/${threadId ?? ""}`,
          prepareSendMessagesRequest({ messages: history }) {
            const lastUser = [...history].reverse().find((m) => m.role === "user")
            const text = lastUser?.parts
              .filter((p) => p.type === "text")
              .map((p) => (p as { text: string }).text)
              .join("") ?? ""

            return {
              body: {
                text,
              },
            }
          },
        }),
      [threadId]
    ),
  })

  const isLoading = status === "submitted" || status === "streaming"

  // 记录「首次发消息刚生成的 id」：该 id 的 URL 跳转不触发拉历史，
  // 否则会把正在流式的消息覆盖掉。
  const justCreatedIdRef = useRef<string | null>(null)

  // threadId 变化（切换会话/进入会话）时，拉取该会话历史回显。
  // 跳过「首次发消息」刚生成的 id（消息正在流式，不应覆盖）。
  useEffect(() => {
    if (!threadId) {
      setMessages([])
      return
    }
    if (threadId === justCreatedIdRef.current) {
      justCreatedIdRef.current = null
      return
    }
    let cancelled = false
    client.api.ai.sessions[":threadId"].messages
      .$get({ param: { threadId } })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return
        const history = (data.messages ?? []).map<UIMessage>((m, i) => ({
          id: `hist-${i}`,
          role: m.role,
          parts: [{ type: "text", text: m.content }],
        }))
        setMessages(history)
      })
    return () => {
      cancelled = true
    }
  }, [threadId, setMessages])

  // 发送消息：若还没有 threadId（首次），先生成新 id 再发
  const handleSubmit = useCallback(
    (text: string) => {
      if (!threadId) {
        const id = crypto.randomUUID()
        justCreatedIdRef.current = id
        onThreadIdChange(id)
      }
      sendMessage({ text })
    },
    [threadId, onThreadIdChange, sendMessage]
  )

  // 首条消息流式完成后，刷新会话列表（此时后端已写入新会话及真实标题）
  const prevStatus = useRef(status)
  useEffect(() => {
    if (prevStatus.current === "streaming" && status === "ready") {
      void refreshSessions()
    }
    prevStatus.current = status
  }, [status, refreshSessions])

  return (
    <>
      <div className="mb-2 text-xs text-muted-foreground p-4">
        thread_id: {threadId ?? "(未创建)"}
      </div>

      {/* MessageList 占满剩余空间；ChatInput 已 fixed 脱离文档流，不挤压消息区 */}
      <MessageList messages={messages} isStreaming={isLoading} />

      <ChatInput disabled={isLoading} onSubmit={handleSubmit} />
    </>
  )
}
