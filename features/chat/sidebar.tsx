"use client"

import { useState } from "react"
import { Trash2Icon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { SessionItem } from "./types"

/**
 * 侧边栏：历史会话列表 + 新建按钮。
 * 每个会话项 hover 时显示删除按钮，点击弹出确认框，确认后才真正删除。
 */
export function Sidebar({
  sessions,
  activeThreadId,
  onSelect,
  onNew,
  onDelete,
}: {
  sessions: SessionItem[]
  activeThreadId: string
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
}) {
  // open：确认框是否打开；target：要删除的会话（打开时设置，关闭动画期间保留，避免文本闪动）
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<SessionItem | null>(null)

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
            <div
              key={s.thread_id}
              className={`group relative flex items-center ${
                s.thread_id === activeThreadId ? "bg-muted" : ""
              }`}
            >
              <button
                onClick={() => onSelect(s.thread_id)}
                className={`min-w-0 flex-1 truncate px-3 py-2 text-left text-sm hover:bg-muted ${
                  s.thread_id === activeThreadId ? "font-medium" : ""
                }`}
              >
                {s.title}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  setTarget(s)
                  setOpen(true)
                }}
                aria-label="删除会话"
                className="mr-1 hidden shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive group-hover:block"
              >
                <Trash2Icon className="size-4" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* 删除确认框 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>删除会话</DialogTitle>
            <DialogDescription>
              确定要删除「{target?.title}」吗？删除后对话记录将无法恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (target) {
                  onDelete(target.thread_id)
                  setOpen(false)
                }
              }}
            >
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
