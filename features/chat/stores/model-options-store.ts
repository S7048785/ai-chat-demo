"use client"

import { create } from "zustand"

/**
 * 本轮模型开关（zustand store，仅内存，刷新回默认）。
 *
 * 两个开关都落在请求体的 `modelKwargs` 里，由后端 middleware 覆盖：
 * - `thinking` 深度思考：默认关。开启后先推理再回答，每轮多约 40% 延迟（实测 992ms → 606ms）。
 * - `search`   联网搜索：默认开。关闭后 prompt_tokens 从约 7000 掉到约 49，
 *   模型只凭训练数据作答、不再带 [n] 引用，适合明显不需要实时信息的闲聊。
 *
 * 都只影响「下一次发送」：请求体在发请求那一刻读取，正在流式输出的那一轮不会变。
 */
interface ModelOptionsState {
  thinking: boolean
  search: boolean
  toggleThinking: () => void
  toggleSearch: () => void
}

export const useModelOptionsStore = create<ModelOptionsState>((set) => ({
  thinking: false,
  search: true,
  toggleThinking: () => set((state) => ({ thinking: !state.thinking })),
  toggleSearch: () => set((state) => ({ search: !state.search })),
}))
