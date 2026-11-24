"use client"

import { useCallback, use } from "react"
import { useRouter } from "next/navigation"
import { ChatWorkspace } from "@/features/chat/chat-workspace"

/**
 * /chat/[threadId] 动态路由页：会话 id 从 URL 读取。
 *
 * 切换会话 = 改 URL（router.push / replace），刷新页面会话不丢。
 * threadId 由 Next.js params 提供（React 19 用 use() 解包）。
 */
export default function ChatThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>
}) {
  const { threadId } = use(params)
  const router = useRouter()

  const handleThreadIdChange = useCallback(
    (id: string) => {
      router.push(`/chat/${id}`)
    },
    [router]
  )

  return (
    <ChatWorkspace threadId={threadId} onThreadIdChange={handleThreadIdChange} />
  )
}
