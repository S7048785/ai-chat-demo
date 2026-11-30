"use client"

import { use } from "react"
import { ChatWorkspace } from "@/features/chat/components/chat-workspace"

/**
 * /chat/[threadId] 动态路由页：会话 id 从 URL 读取。
 *
 * 切换会话 = 改 URL（router.push / replace），刷新页面会话不丢。
 * threadId 由 Next.js params 提供（React 19 用 use() 解包）。
 *
 * 这里才承载 ChatWorkspace（含 useChat）——threadId 一定存在，
 * 避免了入口页 threadId=null 时发请求的空串 404 竞态。
 *
 * 首条消息的衔接由 ChatWorkspace 内部处理：它挂了 key={threadId}，
 * 每次切换会话都重新挂载，挂载时从 draft store consume 首条草稿（若有）自动发送。
 */
export default function ChatThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>
}) {
  const { threadId } = use(params)

  return <ChatWorkspace key={threadId} threadId={threadId} />
}
