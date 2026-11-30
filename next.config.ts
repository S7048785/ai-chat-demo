import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // 关闭 React StrictMode：开发环境的 effect 双执行会与 useChat 的消息准备流程打架
  // （内部用 AbortController + await 处理 files，纯文本首条消息会被 abort、带图会重复发送），
  // 导致 dev 行为与生产不一致。关掉后 dev 与线上行为一致。
  reactStrictMode: false,
  // 启用 React Compiler：自动 memo 组件，减少手动 useMemo/useCallback
  reactCompiler: true,
  // 把 langchain 相关包标记为 server external，
  // 避免 Turbopack 打包时对 initChatModel 内部的动态 import(config.package)
  // 报 "Cannot find module as expression is too dynamic"。
  serverExternalPackages: ["langchain", "@langchain/openai", "@langchain/deepseek", "@langchain/core"],
}

export default nextConfig
