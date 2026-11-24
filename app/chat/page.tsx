"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import { ChatWorkspace } from "@/features/chat/chat-workspace"

/**
 * /chat 入口页：首次进入时还没有会话 id。
 *
 * 首次发消息时生成 uuid，跳转到 /chat/<id>（动态路由页）。
 * 之后所有会话操作都在 /chat/[threadId] 页进行。
 */
export default function ChatEntryPage() {
  const router = useRouter()

  const handleThreadIdChange = useCallback(
    (id: string) => {
      router.push(`/chat/${id}`)
    },
    [router]
  )

  return <ChatWorkspace threadId={null} onThreadIdChange={handleThreadIdChange} />
}
