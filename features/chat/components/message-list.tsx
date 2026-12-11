"use client"

import type { ChatImagePart, ChatMessage, ChatReasoningPart } from "../types"
import { useStickyScroll } from "@/hooks/use-sticky-scroll"
import { Message, MessageContent } from "@/components/ui/message"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Trace } from "@/components/ui/trace"
import { Markdown } from "@/components/markdown"
import { ReasoningLine } from "./reasoning-line"
import { ThinkingIndicator } from "./thinking-indicator"
import { UiPart } from "./ui-part"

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
/**
 * 这条消息是否已经有「看得见」的内容。
 *
 * 必须白名单：只有 text / reasoning 有非空文本、file 有附件才算内容。
 * 反例是 `step-start`——后端 `start-step` 帧会让 useChat 往 parts 里塞一个
 * `{type:"step-start"}`，它不产生任何像素。早先这里用「非 text 一律算内容」的兜底，
 * 结果 assistant 消息一出现就被判定「已有内容」，占位消失、正文还没来，中间空几秒。
 */
const hasVisibleContent = (message: ChatMessage): boolean =>
  message.parts.some((part) => {
    if (part.type === "text" || part.type === "reasoning") return part.text.length > 0
    if (part.type === "file") return true
    // 卡片一出现就算有内容：否则「只有卡片、正文还没来」的那几百毫秒里
    // 占位会一直显示，卡片被挤到下面
    if (part.type === "ui") return true
    // step-start / source / tool 等：要么是结构标记，要么当前未使用，都不算可见内容
    return false
  })

export function MessageList({
  messages,
  isWaiting,
  isStreaming,
}: {
  messages: ChatMessage[]
  /** 请求已发出、还没收到第一个 token：只有「思考中」占位，没有任何增量 */
  isWaiting: boolean
  /** 正在增量输出：最后一条 assistant 消息按「未完成文本」渲染 */
  isStreaming: boolean
}) {
  const { scrollRef, contentRef } = useStickyScroll()

  /**
   * 占位条件不能绑在某个 status 上，必须看「有没有可见内容」。
   *
   * 空白的成因：`streaming` 状态下，后端已经发来 `start` / `start-step` / `text-start`，
   * `useChat` 也建好了 assistant 消息（parts 为空或只有一个空 text part），
   * 但第一个 token 还没到。此时 `isWaiting` 已经是 false，若占位只看它会直接消失，
   * 页面上既没有占位也没有内容 —— 视觉上就是几秒空白。
   */
  const lastMessage = messages[messages.length - 1]
  const isGenerating = isWaiting || isStreaming
  const showThinking =
    isGenerating &&
    (lastMessage === undefined || lastMessage.role === "user" || !hasVisibleContent(lastMessage))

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
            (p): p is ChatImagePart => p.type === "file" && p.mediaType.startsWith("image/")
          )

          // 思考链 part：模型开了 enable_thinking 时才会出现。
          // 一次回复可能有多段 reasoning，每段在同一个 Trace 里占一行。
          const reasoning = m.parts.filter((p): p is ChatReasoningPart => p.type === "reasoning")

          // 最后一段正文的下标：只有它可能是「未写完」的，别把历史段落也标成流式中
          const lastTextIndex = m.parts.reduce(
            (acc, part, i) => (part.type === "text" ? i : acc),
            -1
          )

          // token 用量只属于 assistant 消息，且要等这一轮结束才拿得到
          const usage = m.role === "assistant" ? m.usage : null

          // 只有「正在生成的最后一条 assistant 消息」才算 animating。
          // 不能把全局流式状态传给所有消息：历史消息内容已固定，却被当成
          // 「未完成的流式文本」处理（Streamdown 会补全未闭合语法），
          // 中文加粗（如 **“橘香小排”**（…））会因此渲染出多余的星号。
          //
          // 这里用 isStreaming 而不是「等待中」：等待期还没有增量，
          // 就算最后一条是旧的 assistant 消息（regenerate 场景）也不能标 animating。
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
                    {/*
                      正文段与卡片按 parts 顺序渲染。
                      不能把 text 拼成一个字符串再统一渲染：那样 parts 的顺序信息就丢了，
                      卡片会一律跑到正文前面（先说话、再调工具时顺序就错了）。
                    */}
                    {m.parts.map((part, i) => {
                      if (part.type === "text") {
                        // 纯思考阶段 text 为空，别渲染空 markdown 容器占位
                        return part.text ? (
                          <Markdown
                            key={`text-${i}`}
                            content={part.text}
                            isAnimating={isThisStreaming && i === lastTextIndex}
                          />
                        ) : null
                      }
                      if (part.type === "ui") {
                        // key 用后端给的工具调用 id：流式重排时状态才留在原卡片上
                        return <UiPart key={part.id} props={part.props} />
                      }
                      return null
                    })}
                    {/* token 用量：这一轮结束时才有，所以流式过程中不会出现 */}
                    {usage && (
                      <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                        合计 {usage.total_tokens} tokens
                      </p>
                    )}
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
