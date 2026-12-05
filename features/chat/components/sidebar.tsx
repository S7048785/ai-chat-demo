"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  ListChecksIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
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
import { apiFetch } from "@/lib/api-client"
import { cn } from "@/lib/utils"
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
 *
 * 视觉层级（「选中哪条」一眼可辨）：
 * - 行是圆角卡片，选中态 = bg-background + border + 左侧 2px 指示条；
 *   未选中行 hover 用 bg-muted/60，与选中态不是同一个 token，避免「悬停在选中行上没反馈」。
 * - 更多按钮：选中行常显，其余行 hover / 键盘 focus-within 才显；
 *   触屏（@media(hover:none)）没有 hover，那边保持常显，否则永远点不到。
 */
export function Sidebar() {
  const router = useRouter()
  const params = useParams<{ threadId?: string }>()
  const activeThreadId = params.threadId ?? ""

  const sessions = useSessionsStore((s) => s.sessions)
  const removeSession = useSessionsStore((s) => s.removeSession)
  // 首次拉取是否完成：SSR / 首帧时 sessions 恒为空，此时不能当成「真的没有会话」，
  // 否则会先闪一下空态再换成列表。未完成前这块留白。
  const initialized = useSessionsStore((s) => s.initialized)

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
    await apiFetch(`/api/ai/sessions/${encodeURIComponent(target.thread_id)}`, {
      method: "DELETE",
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
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <span className="text-sm font-medium">历史会话</span>
        <Button size="sm" onClick={handleNew}>
          <PlusIcon />
          新建
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {!initialized ? null : sessions.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <MessagesSquareIcon className="size-6 text-muted-foreground/50" />
            <p className="mt-1 text-xs text-muted-foreground">暂无会话</p>
            <p className="text-xs text-muted-foreground/70">
              发送第一条消息后会出现在这里
            </p>
          </div>
        ) : (
          <nav aria-label="历史会话">
            {sessions.map((s) => {
              const isActive = s.thread_id === activeThreadId
              return (
                <div
                  key={s.thread_id}
                  className={cn(
                    // 行 = 圆角卡片：未选中透明边框占位，切换选中时不会因边框出现而跳动
                    "group/row relative mt-0.5 flex items-center rounded-md border border-transparent transition-colors",
                    isActive
                      ? "border-border bg-background"
                      : "hover:bg-muted/60"
                  )}
                >
                  {/* 选中指示条：贴行左缘、上下各留 8px，避开圆角 */}
                  {isActive && (
                    <span
                      aria-hidden
                      className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary"
                    />
                  )}
                  <button
                    onClick={() => handleSelect(s.thread_id)}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "min-w-0 flex-1 truncate py-2 pl-3 pr-1 text-left text-sm",
                      isActive && "font-medium"
                    )}
                  >
                    {s.title}
                  </button>
                  {/* 更多操作：删除此对话 / 批量管理。选中行常显，其余行 hover 或键盘聚焦时出现 */}
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="更多操作"
                          className={cn(
                            "mr-1 shrink-0 text-muted-foreground transition-opacity",
                            isActive
                              ? "opacity-100"
                              : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
                          )}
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
              )
            })}
          </nav>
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
