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
  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-3xl px-6">
            {messages.map((m) => (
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
                          {m.parts.map((part, i) =>
                            part.type === "text" ? (
                              <span key={i} className="whitespace-pre-wrap">
                                {part.text}
                              </span>
                            ) : null
                          )}
                        </BubbleContent>
                      </Bubble>
                    ) : (
                      m.parts.map((part, i) =>
                        part.type === "text" ? (
                          <Markdown
                            key={i}
                            content={part.text}
                            isAnimating={isStreaming}
                          />
                        ) : null
                      )
                    )}
                  </MessageContent>
                </Message>
              </MessageScrollerItem>
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}
