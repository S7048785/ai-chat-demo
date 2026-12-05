"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { FileUIPart } from "ai"
import { MessageList } from "./message-list"
import { ChatInput } from "./chat-input"
import { apiFetch } from "@/lib/api-client"
import { streamChat } from "../lib/stream-chat"
import type { ChatMessage, ChatPart, HistoryMessage } from "../types"
import { useSessionsStore } from "../stores/sessions-store"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"

/**
 * 聊天主体（不含侧边栏）：状态 + 数据流编排。
 *
 * 与旧实现的差别：不再用 `useChat`，改成自己维护 messages 数组 +
 * `streamChat()` 逐事件解析（协议见 lib/stream-chat.ts）。
 * 之所以还保留 part 结构，是为了让 MessageList 的渲染逻辑不用重写。
 *
 * 只在 /chat/[threadId] 页使用，且挂了 key={threadId}（切换会话必然重新挂载），
 * threadId 一定存在，不会出现空串占位导致的 404。
 */

type ChatStatus = "ready" | "submitted" | "streaming"

/** 一轮发送需要塞进列表的两条消息 + 流式更新的目标 id */
interface SendBatch {
  user: ChatMessage
  assistant: ChatMessage
  assistantId: string
  text: string
  images: string[]
}

/** 构造乐观消息：用户消息 + 内容为空的 assistant 占位（空 parts 时渲染「思考中」） */
const buildBatch = (text: string, files: FileUIPart[]): SendBatch => {
  const assistantId = crypto.randomUUID()
  return {
    user: {
      id: crypto.randomUUID(),
      role: "user",
      parts: [
        ...(text ? [{ type: "text" as const, text }] : []),
        ...files.map((f) => ({
          type: "file" as const,
          mediaType: f.mediaType,
          filename: f.filename,
          url: f.url,
        })),
      ],
    },
    assistant: { id: assistantId, role: "assistant", parts: [] },
    assistantId,
    text,
    images: files.filter((f) => f.mediaType.startsWith("image/")).map((f) => f.url),
  }
}

/** 往 parts 末尾追加增量：同类型并进最后一块，否则新开一块（保住 reasoning → text 的顺序） */
const appendDelta = (parts: ChatPart[], kind: "text" | "reasoning", delta: string): ChatPart[] => {
  const last = parts[parts.length - 1]
  if (last?.type === kind) {
    return [...parts.slice(0, -1), { ...last, text: last.text + delta }]
  }
  return [
    ...parts,
    kind === "text"
      ? { type: "text", text: delta }
      : { type: "reasoning", text: delta, state: "streaming" },
  ]
}

/** 把还没结束的 reasoning 段标成 done（折叠块据此收起） */
const finishReasoning = (parts: ChatPart[]): ChatPart[] =>
  parts.map((part): ChatPart =>
    part.type === "reasoning" && part.state !== "done" ? { ...part, state: "done" } : part
  )

const patchAssistant = (
  list: ChatMessage[],
  id: string,
  update: (parts: ChatPart[]) => ChatPart[]
): ChatMessage[] => list.map((m) => (m.id === id ? { ...m, parts: update(m.parts) } : m))

/** 历史消息 → 渲染模型：reasoning 必须排在 text 之前，否则折叠块会跑到回答下方 */
const toChatMessage = (m: HistoryMessage, index: number): ChatMessage => ({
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

export function ChatWorkspace({ threadId }: { threadId: string }) {
  const refreshSessions = useSessionsStore((s) => s.refreshSessions)

  /**
   * 首条消息在 state 初始化阶段就取出并构造好乐观消息。
   *
   * 为什么不放在 effect 里：组件挂了 key={threadId}，每次切换会话都重新挂载，
   * 惰性初始化只执行一次，正好对应「取一次 pending 草稿」；
   * 更重要的是——在 effect 里同步 setState 会触发 React Compiler 的
   * set-state-in-effect 警告，而这里本来就该在挂载时确定初值。
   */
  const [initial] = useState<SendBatch | null>(() => {
    const pending = useDraftStore.getState().consumePending()
    return pending ? buildBatch(pending.text, pending.files) : null
  })

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    initial ? [initial.user, initial.assistant] : []
  )
  const [status, setStatus] = useState<ChatStatus>(() => (initial ? "submitted" : "ready"))
  const [error, setError] = useState<string | null>(null)

  // 当前这轮流式请求的中断句柄：卸载 / 切换会话时 abort，避免把状态写回已卸载的组件
  const abortRef = useRef<AbortController | null>(null)

  // 首条消息场景跳过拉历史：此时后端还没有该 thread 的历史，拉回来是空数组，
  // 反而会把正在乐观发送的消息覆盖掉。
  const isFirstMessageRef = useRef(initial !== null)

  useEffect(() => {
    if (isFirstMessageRef.current) return
    let cancelled = false
    const controller = new AbortController()

    apiFetch<{ messages: HistoryMessage[] }>(
      `/api/ai/sessions/${encodeURIComponent(threadId)}/messages`,
      { signal: controller.signal }
    )
      .then((data) => {
        if (cancelled) return
        setMessages((data.messages ?? []).map(toChatMessage))
      })
      .catch((err: unknown) => {
        // abort 是正常取消，不当成错误弹给用户
        if (cancelled || controller.signal.aborted) return
        setError(err instanceof Error ? err.message : "历史消息加载失败")
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [threadId])

  // 卸载时中断在途请求（切会话 = 重新挂载，旧组件的流不该继续跑）
  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  /**
   * 跑一轮流式请求。只负责「消费事件 → 更新 assistant 消息」，
   * 不负责往列表里插消息（插入由调用方在事件里/初始化时完成）。
   */
  const runStream = useCallback(
    async (assistantId: string, text: string, images: string[]) => {
      const controller = new AbortController()
      abortRef.current = controller

      // 每次发请求时才读开关：切换开关立刻对下一轮生效
      const options = useModelOptionsStore.getState()

      try {
        for await (const event of streamChat({
          threadId,
          text,
          images,
          thinking: options.thinking,
          search: options.search,
          signal: controller.signal,
        })) {
          if (event.type === "reasoning-delta") {
            setStatus("streaming")
            setMessages((prev) =>
              patchAssistant(prev, assistantId, (parts) =>
                appendDelta(parts, "reasoning", event.delta)
              )
            )
          } else if (event.type === "text-delta") {
            setStatus("streaming")
            setMessages((prev) =>
              patchAssistant(prev, assistantId, (parts) => appendDelta(parts, "text", event.delta))
            )
          } else if (event.type === "error") {
            throw new Error(event.detail)
          } else if (event.type === "done") {
            setMessages((prev) => patchAssistant(prev, assistantId, finishReasoning))
          }
        }
      } catch (err) {
        // 主动中断（切会话 / 卸载）不算失败，直接退出
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : "对话失败，请重试")
        // 一个字都没吐出来的 assistant 消息删掉，别留个空气泡
        setMessages((prev) => prev.filter((m) => m.id !== assistantId || m.parts.length > 0))
      } finally {
        if (!controller.signal.aborted) {
          setStatus("ready")
          abortRef.current = null
          // 流结束后刷新会话列表：新会话的标题是后端在这轮写入的
          void refreshSessions()
        }
      }
    },
    [threadId, refreshSessions]
  )

  // 挂载后自动发送入口页传进来的首条消息。乐观消息已在初始化时插入，
  // 这里只负责起流，所以没有同步 setState。
  //
  // set-state-in-effect 这条规则只能看到 runStream 内部有 setState，
  // 跨 async 边界分析不了；而「挂载后发起一次网络请求」正是 effect 的正当用途
  // （同步外部系统），所以这里显式豁免。
  useEffect(() => {
    if (!initial) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void runStream(initial.assistantId, initial.text, initial.images)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 后续消息：先插乐观消息，再起流 */
  const send = useCallback(
    (text: string, files: FileUIPart[]) => {
      const batch = buildBatch(text, files)
      setMessages((prev) => [...prev, batch.user, batch.assistant])
      setStatus("submitted")
      setError(null)
      void runStream(batch.assistantId, text, batch.images)
    },
    [runStream]
  )

  const handleSubmit = useCallback(
    (text: string, files: FileUIPart[]) => {
      send(text, files)
    },
    [send]
  )

  const isLoading = status !== "ready"

  return (
    <>
      <div className="mb-2 p-4 text-xs text-muted-foreground">thread_id: {threadId}</div>

      {error && (
        <div
          role="alert"
          className="mx-6 mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {/* MessageList 占满剩余空间；ChatInput 已 fixed 脱离文档流，不挤压消息区 */}
      <MessageList messages={messages} isStreaming={isLoading} />

      <ChatInput disabled={isLoading} draftKey={threadId} onSubmit={handleSubmit} />
    </>
  )
}
