"use client"

import { useRef } from "react"
import type { FormEvent, KeyboardEvent } from "react"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { ArrowUpIcon } from "lucide-react"
import { useDraftStore } from "./pending-draft-store"

/**
 * 输入框：参考 shadcn AI Elements 的 chat-example 形态——
 * 多行 textarea + 底部发送按钮（ArrowUp 图标）。
 *
 * - Enter 发送，Shift+Enter 换行。
 * - 草稿按 draftKey 存到 zustand store（每会话独立），切换会话后回来能恢复；
 *   发送时清空该会话草稿。
 */
export function ChatInput({
  disabled,
  draftKey,
  onSubmit,
}: {
  disabled: boolean
  draftKey: string
  onSubmit: (text: string) => void
}) {
  const formRef = useRef<HTMLFormElement>(null)

  // 草稿从 store 读，输入时写回 store，发送时清空
  const draft = useDraftStore((s) => s.drafts[draftKey] ?? "")
  const setDraft = useDraftStore((s) => s.setDraft)
  const clearDraft = useDraftStore((s) => s.clearDraft)

  const canSend = draft.trim().length > 0 && !disabled

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!canSend) return
    onSubmit(draft.trim())
    clearDraft(draftKey)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      formRef.current?.requestSubmit()
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="fixed bottom-0 left-64 right-0 z-10 mx-auto max-w-3xl pb-4"
    >
      <InputGroup className="">
        <InputGroupTextarea
          value={draft}
          onChange={(e) => setDraft(draftKey, e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="输入消息..."
          aria-label="消息"
          className="min-h-14"
          disabled={disabled}
        />
        <InputGroupAddon align="block-end" className="pt-1">
          <InputGroupButton
            type="submit"
            variant="default"
            size="icon-sm"
            disabled={!canSend}
            className="ml-auto"
          >
            <ArrowUpIcon />
            <span className="sr-only">发送</span>
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
