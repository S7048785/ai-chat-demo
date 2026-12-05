"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type FileUIPart, type UIMessage } from "ai"
import { MessageList } from "./message-list"
import { ChatComposer } from "./chat-composer"
import { api, apiUrl } from "@/lib/api"
import type { HistoryMessage } from "@/lib/api"
import { useSessionsStore } from "../stores/sessions-store"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"

/**
 * 聊天主体（不含侧边栏）：状态 + 数据流编排。
 *
 * 流式协议是 **AI SDK 的 UI Message Stream**：后端按协议拼帧
 * （`start` / `start-step` / `text-start|delta|end` / `finish` / `[DONE]`），
 * 这里直接用 `useChat` 消费，不再手写 SSE 解析。
 *
 * 只在 /chat/[threadId] 页使用，且挂了 key={threadId}（切换会话必然重新挂载），
 * threadId 一定存在，不会出现空串占位导致的 404。
 */

/** 历史消息 → UIMessage：reasoning 必须排在 text 之前，否则折叠块会跑到回答下方 */
const toUIMessage = (m: HistoryMessage, index: number): UIMessage => ({
  id: `hist-${index}`,
  role: m.role,
  parts: [
    ...(m.reasoning
      ? [{ type: "reasoning" as const, text: m.reasoning, state: "done" as const }]
      : []),
    ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
    // 历史里只存了图片公网 url（没存 mimeType），按图片 part 还原即可
    ...m.images.map((url) => ({
      type: "file" as const,
      mediaType: "image/png",
      filename: "image",
      url,
    })),
  ],
})

/**
 * 发送参数：有图时带 files（OSS 公网 url）；纯图消息 text 传 undefined，
 * 避免生成一个空的 text part。
 */
const sendArgs = (text: string, files: FileUIPart[]) =>
  files.length > 0 ? { text: text || undefined, files } : { text }

export function ChatWorkspace({ threadId }: { threadId: string }) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  // 挂载时取走待发送首条消息（read-once）。组件挂了 key={threadId}，
  // 每次切换会话都重新挂载，惰性初始化只执行一次，正好对应「取一次」。
  const [initialMessage] = useState(() => useDraftStore.getState().consumePending())

  const { messages, sendMessage, status, setMessages, error } = useChat({
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: apiUrl(`/api/ai/chat-stream/${threadId}`),
          /**
           * 只把最后一条 user 消息发给后端：历史由 checkpointer 按 thread_id 维护，
           * 发全量会让 LangGraph 的 messages reducer 把它们当新消息重复追加。
           *
           * 开关用 getState 读而不是闭包捕获：transport 只依赖 threadId 创建一次，
           * 闭包里的值会停在创建那一刻；getState 在每次发请求时才取值。
           */
          prepareSendMessagesRequest({ messages: history }) {
            const lastUser = [...history].reverse().find((m) => m.role === "user")
            const options = useModelOptionsStore.getState()
            return {
              body: {
                messages: lastUser ? [lastUser] : [],
                thinking: options.thinking,
                search: options.search,
              },
            }
          },
        }),
      [threadId]
    ),
    // 流结束后刷新会话列表：新会话的标题是后端在这轮写入的
    onFinish: () => {
      void refreshSessions()
    },
  })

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
        setMessages(data.messages.map(toUIMessage))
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
  }, [threadId, setMessages])

  // 挂载后自动发送入口页传进来的首条消息。
  // 乐观消息由 useChat 自己插入，这里只负责发起请求，所以没有同步 setState。
  useEffect(() => {
    if (!initialMessage) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void sendMessage(sendArgs(initialMessage.text, initialMessage.files)).catch((err: unknown) => {
      console.error("[chat] 首条消息发送失败：", err, initialMessage)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = useCallback(
    (text: string, files: FileUIPart[]) => {
      void sendMessage(sendArgs(text, files))
    },
    [sendMessage]
  )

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
