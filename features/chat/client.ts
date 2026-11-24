"use client"

import { hc } from "hono/client"
import type { AppType } from "@/server/api/index"

/**
 * Hono RPC 客户端单例。
 *
 * 用 hc<AppType> 拿到类型安全的前端客户端，普通 JSON 接口
 * （如 GET /api/ai/sessions、GET /api/ai/sessions/:id/messages）
 * 走这里做编译期校验的调用。
 *
 * 注意：/api/ai/chat-stream 是 AI SDK 流式响应，不走 RPC
 * （hc 会消费响应体，破坏 useChat 的流式协议），仍用 DefaultChatTransport。
 */
export const client = hc<AppType>("/")
