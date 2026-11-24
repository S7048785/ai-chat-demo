import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { ThinkingIndicator } from "@/features/chat/thinking-indicator"

/**
 * 验证 Vitest 环境：jsdom + @vitejs/plugin-react + @/* 别名 是否正常。
 */
describe("ThinkingIndicator", () => {
  it("渲染「思考中」文案和三个跳动圆点", () => {
    render(<ThinkingIndicator />)

    // 文案
    expect(screen.getByText("思考中")).toBeTruthy()

    // 三个跳动圆点（span 无文字，用 class 判断）
    const dots = document.querySelectorAll(".animate-bounce")
    expect(dots.length).toBe(3)
  })
})
