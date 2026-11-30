"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Drawer, DrawerDescription, DrawerPopup, DrawerTitle } from "@/components/ui/drawer"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { client } from "@/lib/api-client"
import { useSessionsStore } from "../stores/sessions-store"
import type { SessionItem } from "../types"

interface SessionBulkManageDrawerProps {
  /** 抽屉开关（受控）：侧边栏「批量管理」菜单项负责打开 */
  open: boolean
  /**
   * 开关回调。关抽屉时由侧边栏清空勾选（勾选状态放在父级，
   * 因为「打开时预勾选哪条」是由触发它的菜单决定的）。
   */
  onOpenChange: (open: boolean) => void
  /** 会话清单：直接读 store 里那份，批量删除后能立刻反映 */
  sessions: SessionItem[]
  /** 当前打开的会话，删到它时要跳回 /chat 入口 */
  activeThreadId: string
  /** 已勾选的 thread_id 集合（受控） */
  selectedIds: Set<string>
  onSelectedChange: (ids: Set<string>) => void
}

/**
 * 会话批量管理抽屉：从左侧滑出，勾选多条历史会话后一次删除。
 *
 * 用 basecn 的 Drawer（DrawerPopup 自带 Portal + Backdrop + Viewport）。
 * 它默认是「整块可滚动」的弹层，这里覆写成 flex 列：标题和底栏固定、
 * 中间列表单独滚动，会话多时按钮不会跟着滚走。
 * 列表用 -mx-6 抵消弹层自带的 p-6，让整行 hover 背景铺满抽屉宽度。
 *
 * 勾选态由侧边栏持有（打开时按被点击的会话预勾选），这里只负责渲染与删除，
 * 避免在 effect 里同步 setState 重置选中态。
 *
 * 删除是两段确认：先点「删除」弹出 Popover 确认，再真正打批量接口。
 */
export function SessionBulkManageDrawer({
  open,
  onOpenChange,
  sessions,
  activeThreadId,
  selectedIds,
  onSelectedChange,
}: SessionBulkManageDrawerProps) {
  const router = useRouter()
  const removeSessions = useSessionsStore((s) => s.removeSessions)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")

  /** 关闭抽屉：顺手收起确认弹窗、清掉错误，勾选由父级清 */
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setConfirmOpen(false)
      setError("")
    }
    onOpenChange(next)
  }

  const toggleOne = (threadId: string, checked: boolean) => {
    const next = new Set(selectedIds)
    if (checked) next.add(threadId)
    else next.delete(threadId)
    onSelectedChange(next)
  }

  const handleDelete = async () => {
    const threadIds = [...selectedIds]
    if (threadIds.length === 0) return

    setDeleting(true)
    setError("")
    try {
      const res = await client.api.ai.sessions["batch-delete"].$post({ json: { threadIds } })
      if (!res.ok) throw new Error(`批量删除失败（${res.status}）`)

      removeSessions(threadIds)
      // 当前正在看的会话被删掉 → 回 /chat 入口，与单条删除行为一致
      if (threadIds.includes(activeThreadId)) {
        router.push("/chat")
      }
      handleOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : "批量删除失败，请重试")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} swipeDirection="left">
      <DrawerPopup className="flex flex-col overflow-hidden">
        <div className="shrink-0 pb-4">
          <DrawerTitle>对话批量管理</DrawerTitle>
          <DrawerDescription className="text-xs">
            勾选需要删除的历史会话，支持多选。
          </DrawerDescription>
        </div>

        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {sessions.length === 0 ? (
            <div className="px-6 py-2 text-xs text-muted-foreground">暂无会话</div>
          ) : (
            sessions.map((s) => (
              <label
                key={s.thread_id}
                className="flex cursor-pointer items-center justify-between gap-3 px-6 py-2 hover:bg-muted"
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm",
                    s.thread_id === activeThreadId && "font-medium"
                  )}
                >
                  {s.title}
                </span>
                <Checkbox
                  checked={selectedIds.has(s.thread_id)}
                  onCheckedChange={(checked) => toggleOne(s.thread_id, checked)}
                />
              </label>
            ))
          )}
        </div>

        {error ? <p className="shrink-0 pt-2 text-xs text-destructive">{error}</p> : null}

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border pt-4">
          <span className="text-xs text-muted-foreground tabular-nums">
            {`已选 ${selectedIds.size}/${sessions.length}`}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
              取消
            </Button>
            <Popover open={confirmOpen} onOpenChange={setConfirmOpen}>
              <PopoverTrigger
                render={
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={selectedIds.size === 0 || deleting}
                  />
                }
              >
                {deleting ? "删除中…" : "删除"}
              </PopoverTrigger>
              <PopoverContent side="top" align="end">
                <PopoverHeader>
                  <PopoverTitle>确认删除？</PopoverTitle>
                  <PopoverDescription>
                    将删除已选中的 {selectedIds.size} 个会话，删除后对话记录无法恢复。
                  </PopoverDescription>
                </PopoverHeader>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setConfirmOpen(false)}>
                    取消
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleDelete}
                    disabled={deleting}
                  >
                    确认删除
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </DrawerPopup>
    </Drawer>
  )
}
