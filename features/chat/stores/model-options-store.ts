"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * 本轮模型开关（zustand store，**持久化到 localStorage**）。
 *
 * 两个开关都落在请求体的 `modelKwargs` 里，由后端 middleware 覆盖：
 * - `thinking` 深度思考：默认关。开启后先推理再回答，每轮多约 40% 延迟（实测 992ms → 606ms）。
 * - `search`   联网搜索：默认开。关闭后 prompt_tokens 从约 7000 掉到约 49，
 *   模型只凭训练数据作答、不再带 [n] 引用，适合明显不需要实时信息的闲聊。
 *
 * 都只影响「下一次发送」：请求体在发请求那一刻读取，正在流式输出的那一轮不会变。
 *
 * 持久化取舍：
 * - 这是「本机偏好」而不是会话数据：同一浏览器下次打开沿用上次选择，key 全局共享
 *   （不按 threadId 隔离——换会话不该改变我的偏好）。
 * - `skipHydration: true`：服务端/首帧先渲染默认值，挂载后再由 `app/chat/layout.tsx`
 *   调 `persist.rehydrate()`。若让 persist 在创建时自动回填，服务端渲染的按钮态
 *   （aria-pressed / 文案）会与客户端存档不一致，触发 hydration mismatch。
 * - `partialize`：只存两个布尔值，toggle 函数不进 localStorage。
 */
interface ModelOptionsState {
  thinking: boolean;
  search: boolean;
  toggleThinking: () => void;
  toggleSearch: () => void;
}

export const useModelOptionsStore = create<ModelOptionsState>()(
  persist(
    (set) => ({
      thinking: false,
      search: false,
      toggleThinking: () => set((state) => ({ thinking: !state.thinking })),
      toggleSearch: () => set((state) => ({ search: !state.search })),
    }),
    {
      name: "chat-model-options",
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (state) => ({ thinking: state.thinking, search: state.search }),
      version: 1,
    }
  )
);
