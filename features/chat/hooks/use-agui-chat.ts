"use client"

/**
 * 用 AG-UI 官方客户端（`@ag-ui/client` 的 `HttpAgent`）驱动一轮对话。
 *
 * 为什么不用 `useChat`：`useChat` 只认 AI SDK 的 UI Message Stream，后端输出的是
 * AG-UI 事件流（`RUN_STARTED` / `TEXT_MESSAGE_CONTENT` …）。两者帧形状不同，
 * 硬接要在中间再写一层转换，不如直接用 AG-UI 的客户端。
 *
 * 状态怎么分：
 * - `settled`  已定稿的渲染消息（服务端历史 + 之前跑完的轮次）
 * - `turn`     当前这一轮的 AG-UI 消息（`agent.messages`，边流边变）
 * 展示用 `settled + turn` 拼起来，这样历史回填和流式输出不会互相覆盖。
 *
 * 会话记忆在后端：本轮只把**这一条** user 消息交给 agent，历史由 checkpointer
 * 按 threadId 续上。所以 `agent.messages` 每轮都从空开始，不随对话累积。
 */

import { HttpAgent, type Message } from "@ag-ui/client"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { apiUrl } from "@/lib/api"
import { toAguiUserMessage, toRenderMessages } from "../lib/agui-messages"
import { useModelOptionsStore } from "../stores/model-options-store"
import type { ChatMessage, ImageAttachment } from "../types"

/**
 * 与 `useChat` 的 status 取值保持一致，渲染层的判断不用改：
 * - `submitted` 请求已发出、首个事件还没到（「思考中」占位）
 * - `streaming` 正在增量输出
 */
export type ChatStatus = "ready" | "submitted" | "streaming" | "error"

const ENDPOINT = "/api/ai/agent"

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === "AbortError" || /abort|cancel/i.test(error.message))
  )
}

export function useAguiChat(threadId: string) {
  // threadId 交给 HttpAgent：它会填进 RunAgentInput，不用我们手工拼请求体
  const agent = useMemo(
    () => new HttpAgent({ url: apiUrl(ENDPOINT), threadId }),
    [threadId]
  )

  const [settled, setSettled] = useState<ChatMessage[]>([])
  const [turn, setTurn] = useState<readonly Message[]>([])
  const [status, setStatus] = useState<ChatStatus>("ready")
  const [error, setError] = useState<Error | null>(null)

  // 同一时刻只允许一个 run：并发点发送会让 turn/error 互相串味
  const busyRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // 切会话 / 关页面时把在飞的请求掐掉，避免白跑一轮还往 checkpointer 写
      agent.abortRun()
    }
  }, [agent])

  const messages = useMemo(
    () => [...settled, ...toRenderMessages(turn, { streaming: status === "streaming" })],
    [settled, turn, status]
  )

  /** 用服务端历史覆盖已定稿列表（切换会话回显）。 */
  const setHistory = useCallback((history: ChatMessage[]) => setSettled(history), [])

  const send = useCallback(
    async (text: string, files: ImageAttachment[]) => {
      if (busyRef.current) return
      busyRef.current = true
      setError(null)
      setStatus("submitted")

      // 乐观消息：先把这一条塞进 agent 与展示层，用户立刻看到自己发的内容
      const userMessage = toAguiUserMessage(text, files)
      agent.setMessages([userMessage])
      setTurn([userMessage])

      // 开关在发送瞬间取值：store 可能在 hook 创建之后才变
      const { thinking, search } = useModelOptionsStore.getState()

      try {
        await agent.runAgent(
          { runId: crypto.randomUUID(), forwardedProps: { thinking, search } },
          {
            // 每个事件应用完之后都会回调：直接把最新消息数组同步给展示层
            onEvent({ messages: next }) {
              if (!mountedRef.current) return
              setTurn([...next])
              setStatus((prev) => (prev === "error" ? prev : "streaming"))
            },
            // 后端发 RUN_ERROR：错误文案是后端给的 detail，直接呈现。
            // 注意 `runAgent` 此时是**正常 resolve** 的（实测 1.0.5），
            // 错误只从这里出来，所以状态要在这里翻成 error，不能只靠下面的 catch。
            onRunErrorEvent({ event }) {
              if (!mountedRef.current) return
              setError(new Error(event.message))
              setStatus("error")
            },
          }
        )
      } catch (err) {
        if (mountedRef.current && !isAbort(err)) {
          setError(err instanceof Error ? err : new Error(String(err)))
          setStatus("error")
        }
      } finally {
        busyRef.current = false
        if (mountedRef.current) {
          // 定稿：渲染 id 与流式期间一致，React 不会把消息当成新节点重挂载
          const done = toRenderMessages(agent.messages)
          setTurn([])
          setSettled((prev) => [...prev, ...done])
          setStatus((prev) => (prev === "error" ? prev : "ready"))
        }
      }
    },
    [agent]
  )

  return { messages, status, error, send, setHistory }
}
