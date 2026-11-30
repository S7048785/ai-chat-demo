"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { ListChecksIcon, MoreHorizontalIcon, Trash2Icon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useSessionsStore } from "../stores/sessions-store"
import { client } from "@/lib/api-client"
import { SessionBulkManageDrawer } from "./session-bulk-manage-drawer"
import type { SessionItem } from "../types"

/**
 * 侧边栏：历史会话列表 + 新建按钮。
 * 放在 app/chat/layout.tsx 里，常驻在 /chat 这一层，子页面共用。
 *
 * 自包含：会话列表从 zustand store 读，当前会话高亮从 URL（useParams）读，
 * 导航用 router.push 改 URL。
 *
 * 每条会话右侧是「更多」菜单：删除此对话（走确认框 → 后端单删 + 乐观移除，
 * 删的是当前会话则跳回 /chat）与批量管理（打开左侧抽屉，并预勾选本条）。
 */
export function Sidebar() {
  const router = useRouter()
  const params = useParams<{ threadId?: string }>()
  const activeThreadId = params.threadId ?? ""

  const sessions = useSessionsStore((s) => s.sessions)
  const removeSession = useSessionsStore((s) => s.removeSession)

  // open：确认框是否打开；target：要删除的会话（打开时设置，关闭动画期间保留，避免文本闪动）
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<SessionItem | null>(null)

  // 批量管理抽屉：bulkOpen 控制开关；selectedIds 是抽屉里的勾选态，
  // 放在这里因为「打开时预勾选哪条」由触发它的菜单决定，勾选的清空也跟开关同一处处理。
  const [bulkOpen, setBulkOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const handleNew = () => {
    router.push("/chat")
  }

  const handleSelect = (id: string) => {
    router.push(`/chat/${id}`)
  }

  const handleDelete = async () => {
    if (!target) return
    await client.api.ai.sessions[":threadId"].$delete({
      param: { threadId: target.thread_id },
    })
    removeSession(target.thread_id)
    // 删的是当前会话 → 跳回 /chat 入口
    if (target.thread_id === activeThreadId) {
      router.push("/chat")
    }
    setOpen(false)
  }

  const handleBulkManage = (threadId: string) => {
    setSelectedIds(new Set([threadId]))
    setBulkOpen(true)
  }

  /** 抽屉开关：关闭时清空勾选（含取消按钮、Esc、点遮罩、左滑关闭所有路径） */
  const handleBulkOpenChange = (next: boolean) => {
    if (!next) setSelectedIds(new Set())
    setBulkOpen(next)
  }

  return (
    <aside className="flex w-64 flex-col border-r border-border bg-muted/40">
      <div className="flex items-center justify-between border-b border-border p-3">
        <span className="text-sm font-medium">历史会话</span>
        <button
          onClick={handleNew}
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
                onClick={() => handleSelect(s.thread_id)}
                className={`min-w-0 flex-1 truncate px-3 py-2 text-left text-sm hover:bg-muted ${
                  s.thread_id === activeThreadId ? "font-medium" : ""
                }`}
              >
                {s.title}
              </button>
              {/* 更多操作：删除此对话 / 批量管理。始终可见但低对比度，避免只在 hover 时才被发现 */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="更多操作"
                      className="mr-1 shrink-0 text-muted-foreground"
                    />
                  }
                >
                  <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                {/* 菜单贴着按钮右侧展开（side=right）：侧栏只有 16rem 宽，
                    菜单若贴在下方会盖住会话标题，往右飘到聊天区更清爽。
                    菜单经 Portal 渲染到 body，不会被侧栏的 overflow 裁掉。 */}
                <DropdownMenuContent side="right" align="start" sideOffset={4}>
                  <DropdownMenuItem onClick={() => handleBulkManage(s.thread_id)}>
                    <ListChecksIcon />
                    批量管理
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      setTarget(s)
                      setOpen(true)
                    }}
                  >
                    <Trash2Icon />
                    删除此对话
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))
        )}
      </div>

      {/* 删除确认框（单条） */}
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
            <Button variant="destructive" onClick={handleDelete}>
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量管理抽屉 */}
      <SessionBulkManageDrawer
        open={bulkOpen}
        onOpenChange={handleBulkOpenChange}
        sessions={sessions}
        activeThreadId={activeThreadId}
        selectedIds={selectedIds}
        onSelectedChange={setSelectedIds}
      />
    </aside>
  )
}
