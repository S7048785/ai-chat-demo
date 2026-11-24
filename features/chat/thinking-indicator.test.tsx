import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { ThinkingIndicator } from "@/features/chat/thinking-indicator"

/**
 * 验证 Vitest 环境：jsdom + @vitejs/plugin-react + @/* 别名 是否正常。
 */
describe("ThinkingIndicator", () => {
  it("渲染三个跳动的圆点动画（无文字）", () => {
    render(<ThinkingIndicator />)

    // 三个跳动圆点（无文字，用 class 判断）
    const dots = document.querySelectorAll(".animate-bounce")
    expect(dots.length).toBe(3)

    // 容器带无障碍标签
    expect(screen.getByLabelText("正在生成")).toBeTruthy()
  })
})
