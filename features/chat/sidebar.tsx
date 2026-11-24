"use client"

import type { SessionItem } from "./types"

/**
 * 侧边栏：历史会话列表 + 新建按钮。
 * 纯展示组件，会话切换/新建由父组件传入回调。
 */
export function Sidebar({
  sessions,
  activeThreadId,
  onSelect,
  onNew,
}: {
  sessions: SessionItem[]
  activeThreadId: string
  onSelect: (id: string) => void
  onNew: () => void
}) {
  return (
    <aside className="flex w-64 flex-col border-r border-border bg-muted/40">
      <div className="flex items-center justify-between border-b border-border p-3">
        <span className="text-sm font-medium">历史会话</span>
        <button
          onClick={onNew}
          className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground hover:opacity-90"
        >
          新建
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {sessions.length === 0 ? (
          <div className="p-4 text-xs text-muted-foreground">暂无会话</div>
        ) : (
          sessions.map((s) => (
            <button
              key={s.thread_id}
              onClick={() => onSelect(s.thread_id)}
              className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-muted ${
                s.thread_id === activeThreadId ? "bg-muted font-medium" : ""
              }`}
            >
              {s.title}
            </button>
          ))
        )}
      </div>
    </aside>
  )
}
