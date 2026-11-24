"use client"

/**
 * 等待状态指示器：三个依次跳动的小圆点动画（无文字）。
 * 在流式生成、assistant 尚未吐出任何文本时显示。
 */
export function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-1 py-2" aria-label="正在生成">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-2 animate-bounce rounded-full bg-muted-foreground"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </div>
  )
}
