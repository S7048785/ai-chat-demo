"use client"

/* oxlint-disable jsx-a11y/heading-has-content jsx-a11y/anchor-has-content */
import { memo } from "react"
import { defaultRemarkPlugins, Streamdown } from "streamdown"
import remarkCjkFriendly from "remark-cjk-friendly"

/**
 * 流式 Markdown 渲染。
 *
 * 用 Streamdown 替代 react-markdown：它是 react-markdown 的 drop-in 替代，
 * 专为 AI 流式输出优化——能正确渲染「未闭合的加粗/代码块/链接」等
 * 流式过程中的不完整语法，避免逐 token 刷新时排版跳动。
 *
 * 自带 GFM（表格/任务列表/删除线），无需 remark-gfm。
 * 代码块暂不做语法高亮（未引入 @streamdown/code），只做基础底色样式。
 *
 * 用法：支持 children 传法（<Markdown>{md}</Markdown>，react-markdown 标准），
 * 也支持 content prop（<Markdown content={md} />）。
 *
 * @param isAnimating 是否处于流式生成中（assistant 正在输出），
 *   开启后 Streamdown 走渐进渲染优化路径。
 */
export const Markdown = memo(function Markdown({
  content,
  children,
  className,
  isAnimating = false,
}: {
  content?: string
  children?: string
  className?: string
  isAnimating?: boolean
}) {
  return (
    <div className={className}>
      <Streamdown
        isAnimating={isAnimating}
        /**
         * remark-cjk-friendly 修的是 CommonMark 的老毛病：结尾的 `**` 要求右侧是
         * 空白或标点才算闭合，所以 `**《书名》**里` / `**“引号”**素材` 会整对退化成
         * 字面量 —— 中文写作里「加粗后面直接接汉字」太常见，表现就像随机漏渲染。
         *
         * Streamdown 的 remarkPlugins 是**替换**而非追加，必须把默认插件一起带上，
         * 否则 GFM（表格/任务列表/删除线）会失效。
         */
        remarkPlugins={[...Object.values(defaultRemarkPlugins), remarkCjkFriendly]}
        /**
         * 只在流式中开启「补全未闭合语法」：
         * 内容已完整时它反而会帮倒忙 —— 像 `**“橘香小排”**（用…），` 这种，
         * 它会以为还有未闭合的 `**`，在末尾补一个，渲染出多余的星号。
         * 流式结束（isAnimating 变 false）后必须关掉，保证最终结果精确。
         */
        parseIncompleteMarkdown={isAnimating}
        components={{
          h1: (props) => (
            <h1 className="mb-2 mt-4 text-lg font-semibold first:mt-0" {...props} />
          ),
          h2: (props) => (
            <h2 className="mb-2 mt-4 text-base font-semibold first:mt-0" {...props} />
          ),
          h3: (props) => (
            <h3 className="mb-1 mt-3 text-sm font-semibold first:mt-0" {...props} />
          ),
          p: (props) => <p className="my-1.5 first:mt-0 last:mb-0" {...props} />,
          ul: (props) => (
            <ul className="my-1.5 list-disc space-y-0.5 pl-5" {...props} />
          ),
          ol: (props) => (
            <ol className="my-1.5 list-decimal space-y-0.5 pl-5" {...props} />
          ),
          li: (props) => <li className="leading-relaxed" {...props} />,
          blockquote: (props) => (
            <blockquote
              className="my-2 border-l-2 border-border pl-3 text-muted-foreground"
              {...props}
            />
          ),
          a: (props) => (
            <a
              className="text-primary underline underline-offset-2 hover:opacity-80"
              target="_blank"
              rel="noopener noreferrer"
              {...props}
            />
          ),
          code: (props) => {
            const { className: codeClass, children } = props
            // 多行代码块（带语言标记）由 pre 包裹，这里只处理行内 code
            const isBlock = /language-/.test(codeClass ?? "")
            if (isBlock) {
              return <code className={codeClass}>{children}</code>
            }
            return (
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
                {children}
              </code>
            )
          },
          pre: (props) => (
            <pre className="my-2 overflow-x-auto rounded-lg border border-border bg-muted p-3 text-xs leading-relaxed">
              {props.children}
            </pre>
          ),
          table: (props) => (
            <div className="my-2 overflow-x-auto">
              <table className="w-full border-collapse text-sm" {...props} />
            </div>
          ),
          th: (props) => (
            <th
              className="border border-border bg-muted px-3 py-1.5 text-left font-medium"
              {...props}
            />
          ),
          td: (props) => <td className="border border-border px-3 py-1.5" {...props} />,
          hr: (props) => <hr className="my-3 border-border" {...props} />,
        }}
      >
        {content ?? children}
      </Streamdown>
    </div>
  )
})
