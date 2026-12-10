"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { MessageList } from "./message-list"
import { ChatComposer } from "./chat-composer"
import { api } from "@/lib/api"
import type { HistoryMessage } from "@/lib/api"
import { useAguiChat } from "../hooks/use-agui-chat"
import { useSessionsStore } from "../stores/sessions-store"
import { useDraftStore } from "../stores/pending-draft-store"
import type { ChatMessage, ImageAttachment } from "../types"

/**
 * 聊天主体（不含侧边栏）：页面级编排。
 *
 * 线上协议是 **AG-UI**：请求体 `RunAgentInput`，响应是 `RUN_STARTED` /
 * `REASONING_*` / `TEXT_MESSAGE_*` / `RUN_FINISHED` 事件流。发送、消费、
 * 消息模型转换都在 `use-agui-chat` + `lib/agui-messages`，这里只管
 * 「首条消息自动发」「切换会话拉历史」「跑完刷新侧边栏」。
 *
 * 只在 /chat/[threadId] 页使用，且挂了 key={threadId}（切换会话必然重新挂载），
 * threadId 一定存在，不会出现空串占位导致的 404。
 */

/** 历史消息 → 渲染模型 ChatMessage：reasoning 必须排在 text 之前，否则折叠块会跑到回答下方 */
const toChatMessage = (m: HistoryMessage, index: number): ChatMessage => ({
  id: `hist-${index}`,
  role: m.role,
  parts: [
    ...(m.reasoning
      ? [{ type: "reasoning" as const, text: m.reasoning, state: "done" as const }]
      : []),
    ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
    // 历史里只存了图片公网 url（没存 mimeType），按图片 part 还原即可
    ...(m.images ?? []).map((url) => ({
      type: "file" as const,
      mediaType: "image/png",
      filename: "image",
      url,
    })),
  ],
})

export function ChatWorkspace({ threadId }: { threadId: string }) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  // 挂载时取走待发送首条消息（read-once）。组件挂了 key={threadId}，
  // 每次切换会话都重新挂载，惰性初始化只执行一次，正好对应「取一次」。
  const [initialMessage] = useState(() => useDraftStore.getState().consumePending())

  const { messages, status, error, send, setHistory } = useAguiChat(threadId)

  // 首条消息场景跳过拉历史：此时后端还没有该 thread 的历史，拉回来是空数组，
  // 反而会把正在乐观发送的消息覆盖掉。
  const isFirstMessageRef = useRef(initialMessage !== null)

  useEffect(() => {
    if (isFirstMessageRef.current) return
    let cancelled = false
    const controller = new AbortController()

    api.chat
      .getMessages(threadId, controller.signal)
      .then((data) => {
        if (cancelled) return
        setHistory((data.messages ?? []).map(toChatMessage))
      })
      .catch((err: unknown) => {
        // abort 是正常取消，不当成错误弹给用户
        if (cancelled || controller.signal.aborted) return
        console.error("[chat] 历史加载失败：", err)
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [threadId, setHistory])

  // 挂载后自动发送入口页传进来的首条消息。
  // 乐观消息由 useAguiChat 自己插入，这里只负责发起请求，所以没有同步 setState。
  useEffect(() => {
    if (!initialMessage) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void send(initialMessage.text, initialMessage.files).catch((err: unknown) => {
      console.error("[chat] 首条消息发送失败：", err, initialMessage)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = useCallback(
    (text: string, files: ImageAttachment[]) => {
      void send(text, files)
    },
    [send]
  )

  // 会话标题是后端在本轮写入的：从「跑动中」回到 ready 才刷新，
  // 不能写成「status === ready 就刷新」，否则每次挂载都白打一次接口。
  const previousStatus = useRef(status)
  useEffect(() => {
    const previous = previousStatus.current
    previousStatus.current = status
    const justFinished =
      (previous === "submitted" || previous === "streaming") && status === "ready"
    if (justFinished) void refreshSessions()
  }, [status, refreshSessions])

  const isLoading = status === "submitted" || status === "streaming"

  return (
    <>
      <div className="mb-2 p-4 text-xs text-muted-foreground">thread_id: {threadId}</div>

      {error && (
        <div
          role="alert"
          className="mx-6 mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error.message || "对话失败，请重试"}
        </div>
      )}

      {/* 两种状态分开传：「等待首个 token」与「正在增量输出」的 UI 行为不同 */}
      <MessageList
        messages={messages}
        isWaiting={status === "submitted"}
        isStreaming={status === "streaming"}
      />

      <ChatComposer disabled={isLoading} draftKey={threadId} onSubmit={handleSubmit} />
    </>
  )
}
