import { Hono } from "hono"

import { aiRoutes } from "@/server/api/routes/ai"
import { ossRoutes } from "@/server/api/routes/oss"

/**
 * Hono 应用实例，集中定义所有 /api/* 路由。
 *
 * 这里统一使用 basePath("/api")，这样在定义路由时
 * 写 app.get("/hello") 实际对应 URL /api/hello，
 * 无需在每个 handler 里重复写 /api 前缀。
 *
 * 分层约定：
 * - 本文件只做"组装"：把各个子路由 app.route() 挂进来。
 * - 具体端点逻辑放在 server/api/routes/ 下。
 *
 * 注意：为了 Hono RPC 类型推导，路由必须用链式写法接住返回值，
 * 再用 typeof 导出 AppType（route()/get() 的返回值携带合并后的 Schema，
 * 而 new Hono() 实例本身 Schema 为空，直接 typeof app 会推导成 unknown）。
 */
const routes = new Hono()
  .basePath("/api")
  .get("/", (c) => {
    return c.json({ message: process.env.DASHSCOPE_API_KEY })
  })
  .get("/hello", (c) => {
    return c.json({ message: "Hello from Hono inside Next.js!" })
  })
  // 动态参数示例：GET /api/users/:id
  .get("/users/:id", (c) => {
    const id = c.req.param("id")
    return c.json({ id, name: `User ${id}` })
  })
  // AI 相关接口：/api/ai/*
  .route("/ai", aiRoutes)
  // OSS 上传接口：/api/oss/*
  .route("/oss", ossRoutes)
  // POST 示例：读取 JSON body
  .post("/echo", async (c) => {
    const body = await c.req.json()
    return c.json({ received: body }, 201)
  })
  // 404 兜底（可选，Hono 默认已返回 404）
  .notFound((c) => {
    return c.json({ error: "Not Found" }, 404)
  })

export const app = routes

/**
 * Hono 应用类型，供前端 Hono RPC（hono/client 的 hc）做类型推导。
 * 基于链式 routes 的 typeof，包含所有挂载路由的 Schema。
 */
export type AppType = typeof routes
