import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import path from "node:path"

/**
 * Vitest 配置（测前端 React 组件）。
 *
 * - 用 @vitejs/plugin-react 编译 .tsx（含 JSX/React 19）。
 * - alias @/* 指向项目根，与 tsconfig.json 的 paths 一致。
 * - jsdom 环境，模拟浏览器 DOM。
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
  },
})
