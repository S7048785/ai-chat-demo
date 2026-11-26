"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type UIMessage } from "ai"
import { MessageList } from "@/features/chat/message-list"
import { ChatInput } from "@/features/chat/chat-input"
import { client } from "@/features/chat/client"
import { useSessionsStore } from "@/features/chat/sessions-store"
import { useDraftStore } from "@/features/chat/pending-draft-store"

/**
 * 聊天主体（不含侧边栏）：状态 + 数据流编排。
 *
 * 只在 /chat/[threadId] 页使用，且挂了 key={threadId}（每次切换会话都重新挂载），
 * threadId 一定存在（由 URL 派生并传入），因此 useChat 的 transport api 始终是
 * 带真实 threadId 的完整 URL，不会出现空串占位导致的 404。
 *
 * 首条消息：入口页 /chat 生成 id 后把首条消息写入 zustand pending（待发送）再跳转，
 * 本组件挂载时 consumePending 取走（读后即清空，保证只发一次）并自动发送。
 * 用 store 而非 URL query 是因为消息可能很长（URL 有长度上限、明文暴露在日志）。
 */
export function ChatWorkspace({ threadId }: { threadId: string }) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  // 挂载时取走待发送首条消息（read-once）。组件挂了 key={threadId} 保证每次切换会话
  // 都重新挂载，useState 惰性初始化只在首次挂载执行一次，正好对应「取一次」。
  const [initialDraft] = useState(() => useDraftStore.getState().consumePending())

  const { messages, sendMessage, status, setMessages } = useChat({
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: `/api/ai/chat-stream/${threadId}`,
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

  // 「本次挂载是否是首条消息会话」：用 ref 固定，一旦确定不因后续渲染而改变。
  // 首条消息场景跳过拉历史——此时后端还没有该 thread 的历史，拉历史返回空数组，
  // 反而会把正在乐观发送的用户消息覆盖掉。
  const isFirstMessageRef = useRef(initialDraft !== null)

  useEffect(() => {
    if (isFirstMessageRef.current) return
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

  // 挂载后自动发送入口页传进来的首条草稿（只发一次）
  useEffect(() => {
    if (!initialDraft) return
    void sendMessage({ text: initialDraft })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 发送消息（后续消息，threadId 已存在）
  const handleSubmit = useCallback(
    (text: string) => {
      sendMessage({ text })
    },
    [sendMessage]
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
        thread_id: {threadId}
      </div>

      {/* MessageList 占满剩余空间；ChatInput 已 fixed 脱离文档流，不挤压消息区 */}
      <MessageList messages={messages} isStreaming={isLoading} />

      <ChatInput disabled={isLoading} draftKey={threadId} onSubmit={handleSubmit} />
    </>
  )
}
