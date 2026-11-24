"use client"

import type { UIMessage } from "ai"
import {
  MessageScroller,
  MessageScrollerProvider,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerButton,
} from "@/components/ui/message-scroller"
import { Message, MessageContent } from "@/components/ui/message"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Markdown } from "@/components/markdown"
import { ThinkingIndicator } from "./thinking-indicator"

/**
 * 消息列表：用 shadcn 的 MessageScroller + Message + Bubble 渲染。
 *
 * - MessageScrollerProvider autoScroll 自动跟随底部（上滑翻历史时暂停跟随），
 *   替代之前的 useStickyScroll 自研滚动方案。
 * - 用户消息：右侧 muted 气泡；assistant 消息：左侧流式 markdown。
 * - scrollAnchor 标记在用户消息上（滚动锚点）。
 */
export function MessageList({
  messages,
  isStreaming,
}: {
  messages: UIMessage[]
  isStreaming: boolean
}) {
  // 等待状态：正在流式，且最后一条是用户消息（assistant 还没开始回复）
  const lastMessage = messages[messages.length - 1]
  const showThinking =
    isStreaming && lastMessage?.role === "user"

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-3xl px-6">
            {messages.map((m) => {
              // 提取该消息的纯文本内容
              const text = m.parts
                .filter((p) => p.type === "text")
                .map((p) => (p as { text: string }).text)
                .join("")

              return (
                <MessageScrollerItem
                  key={m.id}
                  messageId={m.id}
                  scrollAnchor={m.role === "user"}
                >
                  <Message align={m.role === "user" ? "end" : "start"}>
                    <MessageContent>
                      {m.role === "user" ? (
                        <Bubble align="end" variant="muted">
                          <BubbleContent>
                            <span className="whitespace-pre-wrap">{text}</span>
                          </BubbleContent>
                        </Bubble>
                      ) : (
                        <Markdown content={text} isAnimating={isStreaming} />
                      )}
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              )
            })}

            {/* 等待状态：模型还没回复时的「思考中」占位 */}
            {showThinking && (
              <MessageScrollerItem messageId="thinking">
                <Message align="start">
                  <MessageContent>
                    <ThinkingIndicator />
                  </MessageContent>
                </Message>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}
