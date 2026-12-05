"use client"

import { useEffect } from "react"
import { useSessionsStore } from "@/features/chat/stores/sessions-store"
import { useModelOptionsStore } from "@/features/chat/stores/model-options-store"
import { Sidebar } from "@/features/chat/components/sidebar"

/**
 * /chat 这一层的 layout：侧边栏常驻，子页面（/chat、/chat/[threadId]）在右侧切换。
 *
 * - 会话列表用 zustand store 共享，侧边栏与聊天页都从 store 读。
 * - 首次挂载时 init 拉取会话列表。
 * - 侧边栏放在这里，路由切换时不会重新挂载，会话列表保持。
 * - 模型开关（思考 / 联网）存在 localStorage，这里挂载后回填一次：
 *   store 用了 `skipHydration`，服务端先按默认值渲染，避免 hydration mismatch。
 */
export default function ChatLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const init = useSessionsStore((s) => s.init)

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    void useModelOptionsStore.persist.rehydrate()
  }, [])

  return (
    <div className="flex h-dvh">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
    </div>
  )
}
