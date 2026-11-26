"use client"

import { create } from "zustand"
import type { FileUIPart } from "ai"

/**
 * 草稿共享状态（zustand store，仅内存，刷新即丢）。
 *
 * 两件独立的事：
 * 1. 每会话编辑草稿（drafts）：输入框内容，按 threadId 隔离。
 *    切换会话 = 切换输入框内容；新建的、还没发消息的会话也有自己的草稿。
 * 2. 待发送首条消息（pending）：入口页 /chat 点发送时，把首条消息标记为
 *    「待发送」，跨路由带到动态页自动发出。读后即清（read-once）。
 *
 * 为什么分开：历史会话的草稿要「显示在输入框等用户继续编辑」，
 * 而入口页的首条消息要「自动发出」，两者语义不同，必须区分。
 *
 * 为什么用 store 而非 URL query 传首条消息：消息可能很长，URL 有长度上限，
 * 且明文暴露在地址栏/历史记录/日志里。
 */
/**
 * 待发送的首条消息：文本 + 已上传到 OSS 的图片。
 *
 * 为什么不是单纯的 string：入口页的首条消息也可能带图，只存文本会把图片丢掉。
 * files 里放的是 OSS 公网 url（不是 File / base64），可直接跨路由传。
 */
export interface PendingMessage {
  text: string
  files: FileUIPart[]
}

interface DraftState {
  /** 每会话编辑草稿（threadId → 输入框未发送文本） */
  drafts: Record<string, string>
  setDraft: (threadId: string, text: string) => void
  clearDraft: (threadId: string) => void

  /** 待发送首条消息（read-once） */
  pending: PendingMessage | null
  setPending: (message: PendingMessage) => void
  consumePending: () => PendingMessage | null
}

export const useDraftStore = create<DraftState>((set, get) => ({
  drafts: {},

  setDraft: (threadId, text) => {
    set((state) => ({ drafts: { ...state.drafts, [threadId]: text } }))
  },

  clearDraft: (threadId) => {
    set((state) => {
      const next = { ...state.drafts }
      delete next[threadId]
      return { drafts: next }
    })
  },

  pending: null,

  setPending: (message) => {
    set({ pending: message })
  },

  consumePending: () => {
    const current: unknown = get().pending
    set({ pending: null })

    if (current == null) return null

    // 兼容 HMR 混合态：上一版 pending 只存纯文本字符串。
    // 不做这层规整的话，ChatWorkspace 拿到的 message.files 是 undefined，
    // buildSendArgs 里 files.length 会抛 TypeError —— 表现为「点了发送却没有任何请求」，
    // 而且因为 effect 抛错，连拉历史的请求也不会发出，页面一片空白。
    if (typeof current === "string") {
      console.warn("[pending] 读到旧结构（纯文本），已按无图消息处理；重启 dev server 可消除")
      return { text: current, files: [] }
    }
    if (typeof current !== "object") return null

    const message = current as Partial<PendingMessage>
    return {
      text: typeof message.text === "string" ? message.text : "",
      files: Array.isArray(message.files) ? message.files : [],
    }
  },
}))
