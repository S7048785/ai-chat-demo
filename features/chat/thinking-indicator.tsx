"use client"

/**
 * 「思考中」等待状态指示器：三个跳动的小圆点 + 文字。
 * 在流式生成、assistant 尚未吐出任何文本时显示。
 */
export function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-2 text-muted-foreground">
      <span className="flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 animate-bounce rounded-full bg-muted-foreground"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </span>
      <span className="text-sm">思考中</span>
    </div>
  )
}
