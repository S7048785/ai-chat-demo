import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // 关闭 React StrictMode：开发环境的 effect 双执行会与 useChat 的消息准备流程打架
  // （内部用 AbortController + await 处理 files，纯文本首条消息会被 abort、带图会重复发送），
  // 导致 dev 行为与生产不一致。关掉后 dev 与线上行为一致。
  reactStrictMode: false,
  // 启用 React Compiler：自动 memo 组件，减少手动 useMemo/useCallback
  reactCompiler: true,
  // 后端已迁到 Python/FastAPI（backend/，独立进程跑在 8000），Next 进程内不再跑 LangChain，
  // 原先为绕开 Turbopack 动态 import 而设的 serverExternalPackages 一并移除。
  // 前端直连后端：浏览器请求 http://127.0.0.1:8000，CORS 在 FastAPI 侧放行。
}

export default nextConfig
