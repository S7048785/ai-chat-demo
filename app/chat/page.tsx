"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import type { ImageAttachment } from "@/features/chat/types"
import { ChatComposer } from "@/features/chat/components/chat-composer"
import { useDraftStore } from "@/features/chat/stores/pending-draft-store"

/**
 * /chat 入口页：还没有会话 id 时进入的「新建会话」引导页。
 *
 * 这里不承载流式会话（流式状态需要稳定的 threadId，只在 [threadId] 页使用），
 * 只渲染一个输入框。入口页本身也是一个草稿槽（draftKey="__new__"），
 * 用户输入的内容会存进 drafts["__new__"]。
 *
 * 用户点发送时：生成 uuid，把首条消息标记为 pending（待发送），
 * 再跳转到 /chat/<id>，由动态页的 ChatWorkspace consume 并自动发送。
 * 输入框的编辑草稿由 ChatInput 内部在发送后清空（clearDraft("__new__")）。
 *
 * 这样消除了「入口页 threadId=null 时用空串占位 api 发请求 → 404」的时序竞态，
 * 同时草稿不塞 URL（消息可能很长，URL 有长度上限、明文暴露在日志）。
 */
export default function ChatEntryPage() {
  const router = useRouter()
  const setPending = useDraftStore((s) => s.setPending)

  const handleSubmit = useCallback(
    // files 默认空数组：万一拿到的是旧版 ChatInput（只传 text），也不会写进 undefined
    (text: string, files: ImageAttachment[] = []) => {
      const id = crypto.randomUUID()
      // 首条消息标记为待发送，动态页挂载后 consume 并自动发送。
      // files 必须一起带上：否则入口页发的第一句话带了图也会被丢掉
      // （图片是已上传好的 OSS url，可直接放进内存 store 跨路由传）。
      setPending({ text, files })
      router.push(`/chat/${id}`)
    },
    [router, setPending]
  )

  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-2 text-xs text-muted-foreground p-4">
        thread_id: (未创建，发送首条消息后生成)
      </div>
      <div className="flex-1" />
      <ChatComposer disabled={false} draftKey="__new__" onSubmit={handleSubmit} />
    </div>
  )
}
