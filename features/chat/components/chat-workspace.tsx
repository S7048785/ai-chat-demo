"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type FileUIPart, type UIMessage } from "ai"
import { MessageList } from "./message-list"
import { ChatInput } from "./chat-input"
import { client } from "@/lib/api-client"
import { useSessionsStore } from "../stores/sessions-store"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"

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
/**
 * 统一构造 sendMessage 入参：
 * - 有图 → 带 files（OSS 公网 url）；纯图时 text 传 undefined，避免生成空的 text part
 * - 无图 → 只传 text
 */
const buildSendArgs = (text: string, files: FileUIPart[]) =>
  files.length > 0 ? { text: text || undefined, files } : { text }

export function ChatWorkspace({ threadId }: { threadId: string }) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  // 挂载时取走待发送首条消息（read-once）。组件挂了 key={threadId} 保证每次切换会话
  // 都重新挂载，useState 惰性初始化只在首次挂载执行一次，正好对应「取一次」。
  const [initialMessage] = useState(() => useDraftStore.getState().consumePending())

  const { messages, sendMessage, status, setMessages } = useChat({
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: `/api/ai/chat-stream/${threadId}`,
          /**
           * 只把最后一条 user 消息原样（UIMessage）发给后端，不再手工拼 text：
           * 历史由后端 checkpointer 按 thread_id 维护，发全量会让历史重复累积
           * （toBaseMessages 不保留 UIMessage.id，LangGraph 会全部当新消息追加）。
           */
          prepareSendMessagesRequest({ messages: history }) {
            const lastUser = [...history].reverse().find((m) => m.role === "user")
            return {
              body: {
                messages: lastUser ? [lastUser] : [],
                /**
                 * 用 getState 读而不是闭包捕获 state：
                 * transport 只依赖 threadId 创建一次，闭包里的值会一直停在创建那一刻；
                 * getState 在每次发请求时才取值，切换开关立刻对下一轮生效，
                 * 也不需要因为开关变化重建 transport。
                 */
                thinking: useModelOptionsStore.getState().thinking,
                search: useModelOptionsStore.getState().search,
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
  const isFirstMessageRef = useRef(initialMessage !== null)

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
          parts: [
            // 思考链排在正文前，和流式时的 part 顺序保持一致（否则折叠块会跑到回答下面）
            ...(m.reasoning
              ? [{ type: "reasoning" as const, text: m.reasoning, state: "done" as const }]
              : []),
            ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
            // 历史里只存了图片公网 url（没存 mimeType），按图片 part 还原即可；
            // 渲染侧只判 mediaType 的 image/ 前缀
            ...m.images.map((url) => ({
              type: "file" as const,
              mediaType: "image/png",
              url,
            })),
          ],
        }))
        setMessages(history)
      })
    return () => {
      cancelled = true
    }
  }, [threadId, setMessages])

  // 挂载后自动发送入口页传进来的首条消息（带图时连图片一起发）。
  //
  // 只在挂载时执行一次：组件挂了 key={threadId}，切换会话必然重新挂载，
  // 而 initialMessage 来自 useState 惰性初始化（read-once），不会重复。
  // 配合 next.config.ts 关闭的 reactStrictMode，这里的 effect 不会被双执行。
  useEffect(() => {
    if (!initialMessage) return
    // 显式接住失败：否则 sendMessage 抛错时页面毫无反应，只能靠服务端日志判断
    void sendMessage(buildSendArgs(initialMessage.text, initialMessage.files)).catch((err) => {
      console.error("[chat] 首条消息发送失败：", err, initialMessage)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 发送消息（后续消息，threadId 已存在）
  const handleSubmit = useCallback(
    (text: string, files: FileUIPart[]) => {
      sendMessage(buildSendArgs(text, files))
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
