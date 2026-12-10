"use client"

import { useCallback, useEffect, useRef } from "react"
import type { ImageAttachment } from "../types"

import { ChatInput } from "./chat-input"
import { useImageUpload } from "../hooks/use-image-upload"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"

/**
 * 输入区的容器：把「状态从哪来」和「提交做什么」都留在这里，
 * ChatInput 只接收受控值 + 回调，变成纯展示壳。
 *
 * 组装了三件事：
 * 1. 草稿（zustand，按 draftKey 隔离）；
 * 2. 本轮模型开关（思考 / 联网）；
 * 3. 图片上传编排（useImageUpload：数量上限、并发、失败重试、abort）。
 *    图片状态按 draftKey 存在 draft store 里，**切换会话不丢，上传继续**。
 *
 * 提交守卫也在这里：先按最新上传状态校验，全部成功才把 text + attachments 交给上层。
 */
export function ChatComposer({
  draftKey,
  disabled,
  onSubmit,
}: {
  draftKey: string
  disabled: boolean
  onSubmit: (text: string, files: ImageAttachment[]) => void
}) {
  const draft = useDraftStore((s) => s.drafts[draftKey] ?? "")
  const setDraft = useDraftStore((s) => s.setDraft)
  const clearDraft = useDraftStore((s) => s.clearDraft)

  const thinking = useModelOptionsStore((s) => s.thinking)
  const toggleThinking = useModelOptionsStore((s) => s.toggleThinking)
  const search = useModelOptionsStore((s) => s.search)
  const toggleSearch = useModelOptionsStore((s) => s.toggleSearch)

  const {
    images,
    notice,
    blockedReason,
    attachments,
    maxCount,
    failedCount,
    addFiles,
    remove,
    retry,
    reset,
    checkReady,
    warn,
  } = useImageUpload(draftKey)

  // 图片必须全部上传成功才能发：还在上传、或有任何一张失败，blockedReason 都非空
  const canSubmit = (draft.trim().length > 0 || attachments.length > 0) && !disabled && !blockedReason

  // 「选文件被拒」和「当前为什么不能发」合成一行；有失败/被拒时用错误色
  const hint = [notice, blockedReason].filter(Boolean).join("；") || null
  const hintTone: "muted" | "error" = notice || failedCount > 0 ? "error" : "muted"

  /**
   * 提交回调要稳定：draft 每敲一个字都变，attachments 每次图片状态变化都会换新数组。
   * 把它们放进依赖数组，等于每击键都重建一次 handleSubmit，
   * 连带 ChatInput 的 onSubmit prop 也变，白掉一层渲染。
   *
   * 这里只把「最新值」同步到 ref；handleSubmit 在事件触发时读 ref，
   * 依赖数组只剩稳定项（disabled 只在流式开始/结束时变）。
   */
  const draftRef = useRef(draft)
  const attachmentsRef = useRef(attachments)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])

  const handleSubmit = useCallback(() => {
    if (disabled) return

    // 二次校验：按钮的 disabled 只是渲染态，这里读最新的上传状态，
    // 拦住「最后一张刚失败」或「状态切换瞬间被程序化提交」的情况
    const blocked = checkReady()
    if (blocked) {
      warn(blocked)
      return
    }

    const text = draftRef.current.trim()
    const files = attachmentsRef.current
    if (!text && files.length === 0) return

    onSubmit(text, files)
    clearDraft(draftKey)
    // 发送即清空：abort 在途上传、revoke 预览地址
    reset()
  }, [disabled, checkReady, warn, onSubmit, clearDraft, draftKey, reset])

  return (
    <ChatInput
      draft={draft}
      disabled={disabled}
      thinking={thinking}
      search={search}
      images={images}
      maxImages={maxCount}
      hint={hint}
      hintTone={hintTone}
      canSubmit={canSubmit}
      onDraftChange={(value) => setDraft(draftKey, value)}
      onFilesPicked={addFiles}
      onRemoveImage={remove}
      onRetryImage={retry}
      onToggleThinking={toggleThinking}
      onToggleSearch={toggleSearch}
      onSubmit={handleSubmit}
    />
  )
}
