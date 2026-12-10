"use client"

import { create } from "zustand"
import type { ImageAttachment } from "../types"

import type { PendingImage } from "../types"

/**
 * 草稿共享状态（zustand store，仅内存，刷新即丢）。
 *
 * 三件独立的事：
 * 1. 每会话编辑草稿（drafts）：输入框文本，按 threadId 隔离。
 * 2. 每会话待发送图片（images）：同样是「还没发出去的东西」，必须和草稿一样跨会话保留。
 *    之前放在上传 hook 的本地 state 里，`ChatWorkspace` 挂 key={threadId} 一切换就重建，
 *    图片全丢、在途上传被 abort 成死状态——这是本 store 存在的原因。
 * 3. 待发送首条消息（pending）：入口页 /chat 点发送时跨路由带到动态页，读后即清。
 *
 * 为什么都用 store 而非 URL query：消息可能很长，URL 有长度上限，且明文暴露在地址栏/日志里；
 * 图片更是 object URL，根本没法放 URL。
 */
export interface PendingMessage {
  text: string
  files: ImageAttachment[]
}

interface DraftState {
  /** 每会话编辑草稿（threadId → 输入框未发送文本） */
  drafts: Record<string, string>
  setDraft: (threadId: string, text: string) => void
  clearDraft: (threadId: string) => void

  /**
   * 每会话待发送图片（threadId → 图片列表，含上传状态）。
   *
   * 只放「可序列化」的展示字段（previewUrl / mediaType / filename / status / url / error）；
   * File 对象和 AbortController 放在上传 hook 的模块级 registry 里，不进 store。
   */
  images: Record<string, PendingImage[]>
  setImages: (threadId: string, updater: (prev: PendingImage[]) => PendingImage[]) => void
  clearImages: (threadId: string) => void

  /** 待发送首条消息（read-once） */
  pending: PendingMessage | null
  setPending: (message: PendingMessage) => void
  consumePending: () => PendingMessage | null
}

/** 空列表常量：selector 里返回同一个引用，避免每次渲染都触发重渲染 */
const EMPTY_IMAGES: PendingImage[] = []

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

  images: {},

  setImages: (threadId, updater) => {
    set((state) => ({
      images: { ...state.images, [threadId]: updater(state.images[threadId] ?? EMPTY_IMAGES) },
    }))
  },

  clearImages: (threadId) => {
    set((state) => {
      const next = { ...state.images }
      delete next[threadId]
      return { images: next }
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
    // buildBatch 里 files.length 会抛 TypeError —— 表现为「点了发送却没有任何请求」，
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

/** 读取某会话的待发送图片（无则返回共享空数组） */
export const selectImages = (threadId: string) => (state: DraftState) =>
  state.images[threadId] ?? EMPTY_IMAGES
