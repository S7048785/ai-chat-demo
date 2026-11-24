"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type UIMessage } from "ai"
import { Sidebar } from "@/features/chat/sidebar"
import { MessageList } from "@/features/chat/message-list"
import { ChatInput } from "@/features/chat/chat-input"
import { client } from "@/features/chat/client"
import type { SessionItem } from "@/features/chat/types"

/**
 * 聊天主体（不含页面路由）：状态 + 数据流编排，UI 拆到 features/chat/ 下。
 *
 * 被 /chat（入口）和 /chat/[threadId]（动态页）两个路由复用。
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
  // 会话列表（侧边栏）
  const [sessions, setSessions] = useState<SessionItem[]>([])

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

  // 拉取会话列表（走 Hono RPC，类型由后端自动推导）
  const refreshSessions = useCallback(async () => {
    const res = await client.api.ai.sessions.$get()
    const data = await res.json()
    setSessions(data.sessions ?? [])
  }, [])

  // 初次挂载拉取会话列表
  useEffect(() => {
    let cancelled = false
    client.api.ai.sessions
      .$get()
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setSessions(data.sessions ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 切换会话：拉历史回显 + 切 thread_id（改 URL）
  const switchSession = useCallback(
    async (id: string) => {
      onThreadIdChange(id)
      const res = await client.api.ai.sessions[":threadId"].messages.$get({
        param: { threadId: id },
      })
      const data = await res.json()
      const history = (data.messages ?? []).map<UIMessage>((m, i) => ({
        id: `hist-${i}`,
        role: m.role,
        parts: [{ type: "text", text: m.content }],
      }))
      setMessages(history)
    },
    [setMessages, onThreadIdChange]
  )

  // 新建会话：生成新 id + 清空消息，不插入侧边栏。
  // 侧边栏条目在用户发送首条消息后、由「流式完成刷新」逻辑从后端拉取（含真实标题）。
  const newSession = useCallback(() => {
    onThreadIdChange(crypto.randomUUID())
    setMessages([])
  }, [setMessages, onThreadIdChange])

  // 删除会话：调后端删除 + 本地移除条目；若删的是当前会话则切到新会话
  const deleteSession = useCallback(
    async (id: string) => {
      await client.api.ai.sessions[":threadId"].$delete({
        param: { threadId: id },
      })
      setSessions((prev) => prev.filter((s) => s.thread_id !== id))
      if (id === threadId) {
        onThreadIdChange(crypto.randomUUID())
        setMessages([])
      }
    },
    [threadId, setMessages, onThreadIdChange]
  )

  // 发送消息：若还没有 threadId（首次），先生成新 id 再发
  const handleSubmit = useCallback(
    (text: string) => {
      if (!threadId) {
        onThreadIdChange(crypto.randomUUID())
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
    <div className="flex h-dvh">
      <Sidebar
        sessions={sessions}
        activeThreadId={threadId ?? ""}
        onSelect={switchSession}
        onNew={newSession}
        onDelete={deleteSession}
      />

      {/* 聊天区 */}
      <div className="mx-auto flex min-w-0 flex-1 flex-col">
        <div className="mb-2 text-xs text-muted-foreground p-4">
          thread_id: {threadId ?? "(未创建)"}
        </div>

        <div className="flex min-h-0 flex-1 flex-col mb-4">
          <MessageList messages={messages} isStreaming={isLoading} />

          <ChatInput disabled={isLoading} onSubmit={handleSubmit} />
        </div>
      </div>
    </div>
  )
}
