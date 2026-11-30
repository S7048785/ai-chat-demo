"use client"

import { create } from "zustand"
import { client } from "@/features/chat/client"
import type { SessionItem } from "@/features/chat/types"

/**
 * 会话列表共享状态（zustand store）。
 *
 * 侧边栏（app/chat/layout.tsx）与聊天页都要读会话清单，
 * 用 zustand 共享，避免各自拉一份、状态不同步。
 *
 * - sessions：会话清单
 * - initialized：是否已完成首次拉取（避免重复请求）
 * - init / refreshSessions：拉取清单
 * - removeSession：本地移除一条（删除会话后乐观更新）
 * - removeSessions：本地移除一批（批量删除后乐观更新）
 */
interface SessionsState {
  sessions: SessionItem[]
  initialized: boolean
  init: () => Promise<void>
  refreshSessions: () => Promise<void>
  removeSession: (threadId: string) => void
  removeSessions: (threadIds: string[]) => void
}

export const useSessionsStore = create<SessionsState>((set) => ({
  sessions: [],
  initialized: false,

  init: async () => {
    const res = await client.api.ai.sessions.$get()
    const data = await res.json()
    set({ sessions: data.sessions ?? [], initialized: true })
  },

  refreshSessions: async () => {
    const res = await client.api.ai.sessions.$get()
    const data = await res.json()
    set({ sessions: data.sessions ?? [] })
  },

  removeSession: (threadId) => {
    set((state) => ({
      sessions: state.sessions.filter((s) => s.thread_id !== threadId),
    }))
  },

  removeSessions: (threadIds) => {
    // 用 Set 查表，避免 filter 里嵌套 includes 变成 O(n*m)
    const removing = new Set(threadIds)
    set((state) => ({
      sessions: state.sessions.filter((s) => !removing.has(s.thread_id)),
    }))
  },
}))
