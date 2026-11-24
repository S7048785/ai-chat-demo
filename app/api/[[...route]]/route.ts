import { handle } from "@hono/vercel"

import { app } from "@/server/api"

/**
 * Catch-all 路由：兜住所有 /api/* 请求，转交给 Hono 实例处理。
 *
 * [[...route]] 是"可选 catch-all"段：
 * - 能匹配 /api、/api/hello、/api/users/1 等任意深度路径
 * - 双中括号表示连 /api 本身（零段）也能匹配
 *
 * handle(app) 是 @hono/vercel 适配器，把 Hono 实例
 * 翻译成 Next.js Route Handler 认识的 GET/POST/... 导出。
 */
export const GET = handle(app)
export const POST = handle(app)
export const PUT = handle(app)
export const PATCH = handle(app)
export const DELETE = handle(app)
