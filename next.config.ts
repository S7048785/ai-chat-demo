import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // 启用 React Compiler：自动 memo 组件，减少手动 useMemo/useCallback
  reactCompiler: true,
  // 把 langchain 相关包标记为 server external，
  // 避免 Turbopack 打包时对 initChatModel 内部的动态 import(config.package)
  // 报 "Cannot find module as expression is too dynamic"。
  serverExternalPackages: ["langchain", "@langchain/openai", "@langchain/core"],
}

export default nextConfig
