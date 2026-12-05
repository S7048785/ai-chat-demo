"use client"

import type { FileUIPart } from "ai"
import { useStickyScroll } from "@/hooks/use-sticky-scroll"
import type { ChatMessage, ReasoningPart } from "../types"
import { Message, MessageContent } from "@/components/ui/message"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Trace } from "@/components/ui/trace"
import { Markdown } from "@/components/markdown"
import { ReasoningLine } from "./reasoning-line"
import { ThinkingIndicator } from "./thinking-indicator"

/**
 * 消息列表：自研 useStickyScroll 滚动方案（替代 shadcn MessageScroller）。
 *
 * 背景：MessageScroller 用 scrollAnchor 计数 + content-visibility:auto 估算高度，
 * 流式输出时会出现「AI 刚输出时聊天区跳到顶层」的 bug（估算高度未稳定导致
 * scrollToEnd 算出错误目标位置）。useStickyScroll 只用 ResizeObserver + sticky
 * 开关，逻辑简单、无 content-visibility，绕开了该问题。
 *
 * - 外层滚动容器挂 scrollRef（overflow-y-auto），内层内容层挂 contentRef。
 * - 用户消息：右侧 muted 气泡；assistant 消息：左侧流式 markdown。
 * - 上滑翻历史时停止跟随，滑回底部恢复跟随（见 docs/deepseek-scroll.md）。
 */
export function MessageList({
  messages,
  isStreaming,
}: {
  messages: ChatMessage[]
  isStreaming: boolean
}) {
  const { scrollRef, contentRef } = useStickyScroll()

  // 等待状态：正在流式，且最后一条还没吐出任何内容（用户消息刚发出去，
  // 或者 assistant 占位消息的 parts 还是空的）
  const lastMessage = messages[messages.length - 1]
  const showThinking =
    isStreaming &&
    (lastMessage?.role === "user" ||
      (lastMessage?.role === "assistant" && lastMessage.parts.length === 0))

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-contain">
      <div
        ref={contentRef}
        className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 pb-38"
      >
        {messages.map((m) => {
          // 提取该消息的纯文本内容
          const text = m.parts
            .filter((p) => p.type === "text")
            .map((p) => (p as { text: string }).text)
            .join("")

          // 图片 part：当前只有图片上传走 file part，按 mediaType 前缀筛出来
          const images = m.parts.filter(
            (p): p is FileUIPart => p.type === "file" && p.mediaType.startsWith("image/")
          )

          // 思考链 part：模型开了 enable_thinking 时才会出现。
          // 一次回复可能有多段 reasoning，每段在同一个 Trace 里占一行。
          const reasoning = m.parts.filter((p): p is ReasoningPart => p.type === "reasoning")

          // 只有「正在生成的最后一条 assistant 消息」才算 animating。
          // 不能把全局 isStreaming 传给所有消息：历史消息内容已固定，却被当成
          // 「未完成的流式文本」处理（Streamdown 会补全未闭合语法），
          // 中文加粗（如 **“橘香小排”**（…））会因此渲染出多余的星号。
          const isThisStreaming = isStreaming && m.role === "assistant" && m.id === lastMessage?.id

          return (
            <Message
              key={m.id}
              // 便于在 Elements 面板区分消息来源：
              // hist-* = 从服务端历史回填；其他 = 本地乐观消息（发送时生成）
              data-message-id={m.id}
              align={m.role === "user" ? "end" : "start"}
            >
              <MessageContent>
                {m.role === "user" ? (
                  <Bubble align="end" variant="muted">
                    <BubbleContent>
                      <div className="flex flex-col gap-2">
                        {images.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {images.map((img) => (
                              <img
                                key={img.url}
                                src={img.url}
                                alt={img.filename ?? "图片"}
                                className="max-h-56 max-w-full rounded-lg object-cover"
                              />
                            ))}
                          </div>
                        )}
                        {text && <span className="whitespace-pre-wrap">{text}</span>}
                      </div>
                    </BubbleContent>
                  </Bubble>
                ) : (
                  <>
                    {/* 思考链放在正文上方：它是「回答之前」的内容，顺序上先于 markdown */}
                    {reasoning.length > 0 && (
                      <Trace>
                        {reasoning.map((part, i) => (
                          <ReasoningLine
                            key={i}
                            text={part.text}
                            // state 缺省时按「还在流」处理：只在最后一条 assistant 消息上成立
                            running={isThisStreaming && part.state !== "done"}
                          />
                        ))}
                      </Trace>
                    )}
                    {/* 纯思考阶段 text 为空，别渲染空 markdown 容器占位 */}
                    {text && <Markdown content={text} isAnimating={isThisStreaming} />}
                  </>
                )}
              </MessageContent>
            </Message>
          )
        })}

        {/* 等待状态：模型还没回复时的「思考中」占位 */}
        {showThinking && (
          <Message align="start">
            <MessageContent>
              <ThinkingIndicator />
            </MessageContent>
          </Message>
        )}
      </div>
    </div>
  )
}
