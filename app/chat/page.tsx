"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type UIMessage } from "ai"
import { Sidebar } from "@/features/chat/sidebar"
import { MessageList } from "@/features/chat/message-list"
import { ChatInput } from "@/features/chat/chat-input"
import { client } from "@/features/chat/client"
import type { SessionItem } from "@/features/chat/types"

/**
 * AI 聊天 demo（流式 + 短期记忆 + 侧边历史会话列表）。
 * 本文件只做编排：状态 + 数据流，UI 拆到 features/chat/ 下各组件。
 *
 * 关键设计（会话 id 生成方案参考 DeepSeek chat-demo，详见 docs/deepseek-threadid.md）：
 * - thread_id 初始用 useId（服务端/客户端一致，避免 hydration 失败），
 *   「新建会话」时用 crypto.randomUUID() 生成新 id（在事件处理器里，符合 React Compiler）。
 * - transport 用 useMemo 依赖 threadId 重建，闭包始终拿到当前 id（不访问 ref）。
 * - 后端只收 { text, thread_id }，历史由 checkpointer（Redis）按 thread_id 维护。
 * - 会话清单存 SQLite，侧边栏从 GET /api/ai/sessions 拉取；
 *   切换会话时从 GET /api/ai/sessions/:id/messages 拉历史回显。
 */
export default function ChatPage() {
  // 初始 id：useId 生成稳定值（服务端/客户端一致，不 hydration 失败）
  const initialThreadId = useId()
  const [threadId, setThreadId] = useState<string>(initialThreadId)

  // 会话列表（侧边栏）
  const [sessions, setSessions] = useState<SessionItem[]>([])

  const { messages, sendMessage, status, setMessages } = useChat({
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: "/api/ai/chat-stream",
          prepareSendMessagesRequest({ messages: history }) {
            const lastUser = [...history].reverse().find((m) => m.role === "user")
            const text = lastUser?.parts
              .filter((p) => p.type === "text")
              .map((p) => (p as { text: string }).text)
              .join("") ?? ""

            return {
              body: {
                text,
                thread_id: threadId,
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

  // 切换会话：拉历史回显 + 切换 thread_id
  const switchSession = useCallback(
    async (id: string) => {
      setThreadId(id)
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
    [setMessages]
  )

  // 新建会话：生成新 id + 清空消息 + 乐观插入侧边栏占位条目
  const newSession = useCallback(() => {
    const id = crypto.randomUUID()
    setThreadId(id)
    setMessages([])
    // 乐观更新：先插入「新会话」占位（后端在首条消息后才写真实标题）
    setSessions((prev) => [
      { thread_id: id, title: "新会话", updated_at: Date.now() },
      ...prev,
    ])
  }, [setMessages])

  // 删除会话：调后端删除 + 本地移除条目；若删的是当前会话则切到新会话
  const deleteSession = useCallback(
    async (id: string) => {
      await client.api.ai.sessions[":threadId"].$delete({
        param: { threadId: id },
      })
      setSessions((prev) => prev.filter((s) => s.thread_id !== id))
      if (id === threadId) {
        setThreadId(crypto.randomUUID())
        setMessages([])
      }
    },
    [threadId, setMessages]
  )

  // 首条消息流式完成后，刷新会话列表拿真实标题（替换占位条目）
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
        activeThreadId={threadId}
        onSelect={switchSession}
        onNew={newSession}
        onDelete={deleteSession}
      />

      {/* 聊天区 */}
      <div className="mx-auto flex min-w-0 flex-1 flex-col">
        <div className="mb-2 text-xs text-muted-foreground p-4">
          thread_id: {threadId}
        </div>

        <div className="flex min-h-0 flex-1 flex-col mb-4">
          <MessageList messages={messages} isStreaming={isLoading} />

          <ChatInput
            disabled={isLoading}
            onSubmit={(text) => sendMessage({ text })}
          />
        </div>
      </div>
    </div>
  )
}
