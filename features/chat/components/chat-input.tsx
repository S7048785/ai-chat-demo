"use client"

import { useRef } from "react"
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react"
import type { FileUIPart } from "ai"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import {
  ArrowUpIcon,
  BrainIcon,
  GlobeIcon,
  ImagePlusIcon,
  Loader2Icon,
  PlusIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"
import { IMAGE_ACCEPT, useImageUpload } from "../hooks/use-image-upload"

/**
 * 输入框：多行 textarea + 底部工具行（图片上传 / 思考与联网开关 / 发送）。
 *
 * - Enter 发送，Shift+Enter 换行；**输入法组字中的回车不发送**（见 handleKeyDown）。
 * - 草稿按 draftKey 存到 zustand store（每会话独立），发送时清空。
 * - 图片：上传编排（并发、失败重试、abort、object URL 清理）全在
 *   `hooks/use-image-upload.ts`，这里只负责渲染与提交；最多 3 张。
 * - 发送时只把 OSS 公网 url 交给上层（不传 base64，避免请求体膨胀）。
 */
export function ChatInput({
  disabled,
  draftKey,
  onSubmit,
}: {
  disabled: boolean
  draftKey: string
  onSubmit: (text: string, files: FileUIPart[]) => void
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 草稿从 store 读，输入时写回 store，发送时清空
  const draft = useDraftStore((s) => s.drafts[draftKey] ?? "")
  const setDraft = useDraftStore((s) => s.setDraft)
  const clearDraft = useDraftStore((s) => s.clearDraft)

  // 本轮模型开关：思考默认关（快），联网默认开（保持原行为）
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
    atLimit,
    failedCount,
    addFiles,
    remove,
    retry,
    reset,
    checkReady,
    warn,
  } = useImageUpload()

  // 图片必须全部上传成功才能发：还在上传、或有任何一张失败，blockedReason 都非空
  const canSend = (draft.trim().length > 0 || attachments.length > 0) && !disabled && !blockedReason

  // 提示区：「选文件被拒」和「当前不能发送的原因」合并展示，后者在上传中只有一句轻提示
  const hint = [notice, blockedReason].filter(Boolean).join("；")
  const hintTone =
    notice || failedCount > 0 ? "text-destructive" : "text-muted-foreground"

  const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    // 清空 value：否则同一张图第二次选择不会触发 change
    e.target.value = ""
    if (picked.length === 0) return
    addFiles(picked)
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (disabled) return

    // 二次校验：按钮的 disabled 只是渲染态，这里读最新的上传状态，
    // 拦住「最后一张刚失败」或「状态切换瞬间被程序化提交」的情况
    const blocked = checkReady()
    if (blocked) {
      warn(blocked)
      return
    }
    if (!draft.trim() && attachments.length === 0) return

    onSubmit(draft.trim(), attachments)
    clearDraft(draftKey)
    // 发送即清空：abort 在途上传、revoke 预览地址
    reset()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    /**
     * 输入法组字期间的回车是「上屏 / 选词」，不是发送。
     *
     * - `isComposing`：compositionstart 之后为 true，最可靠的判据；
     * - `keyCode === 229`：部分浏览器（Safari / 旧 Chromium）在 compositionend
     *   之后紧接的那次 keydown 里 isComposing 已变回 false，但 keyCode 仍是 229。
     *   只判 isComposing 会漏掉这一次，表现就是「选完词顺手回车，消息直接发出去了」。
     */
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return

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
      <input
        ref={fileInputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={handleFiles}
      />

      <InputGroup className="">
        {/* 待发送图片预览：上传中盖 loading，失败可点重试，右上角可移除 */}
        {images.length > 0 && (
          <div className="flex w-full flex-wrap items-center gap-2 px-2.5 pt-2">
            {images.map((img) => (
              <div
                key={img.id}
                className={cn(
                  "relative size-16 overflow-hidden rounded-md border bg-muted",
                  img.status === "failed" ? "border-destructive/60" : "border-border"
                )}
              >
                <img src={img.previewUrl} alt={img.filename} className="size-full object-cover" />
                {img.status === "uploading" && (
                  <div className="absolute inset-0 grid place-items-center bg-background/60">
                    <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                  </div>
                )}
                {img.status === "failed" && (
                  <button
                    type="button"
                    onClick={() => retry(img.id)}
                    aria-label={`重试上传 ${img.filename}`}
                    title={img.error ?? "上传失败，点击重试"}
                    className="absolute inset-0 grid place-items-center bg-destructive/20 text-destructive"
                  >
                    <TriangleAlertIcon className="size-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => remove(img.id)}
                  aria-label={`移除图片 ${img.filename}`}
                  className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-background/85 text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
            <span className="text-xs text-muted-foreground">
              {images.length}/{maxCount}
            </span>
          </div>
        )}

        {/* 选文件被拒 / 上传失败 / 当前不能发送的原因，合并成一行 */}
        {hint && (
          <p className={cn("w-full px-2.5 pt-1 text-xs", hintTone)}>{hint}</p>
        )}

        <InputGroupTextarea
          value={draft}
          onChange={(e) => setDraft(draftKey, e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="输入消息..."
          aria-label="消息"
          className="field-sizing-content min-h-[2lh] max-h-[7lh]"
          disabled={disabled}
        />
        <InputGroupAddon align="block-end" className="pt-1">
          {/* 「+」聚合次要入口：图片上传收进菜单，不再单独占一个图标位 */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton
                  type="button"
                  size="xs"
                  disabled={disabled}
                  aria-label="更多输入选项"
                  className="text-muted-foreground"
                />
              }
            >
              <PlusIcon className="size-6" />
            </DropdownMenuTrigger>
            {/* 输入框贴在页面底部，菜单向上弹；宽度写死，否则会跟着 1 个图标的锚点一样窄 */}
            <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-48">
              {/* 到上限就禁用，别让用户选完文件才被拒 */}
              <DropdownMenuItem disabled={atLimit} onClick={() => fileInputRef.current?.click()}>
                <ImagePlusIcon />
                上传图片
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* 深度思考是高频开关，留在工具行、带文字，不塞进菜单 */}
          <InputGroupButton
            type="button"
            size="md"
            disabled={disabled}
            aria-pressed={thinking}
            title={
              thinking
                ? "深度思考：已开启（先推理再回答，每轮多约 40% 延迟）"
                : "深度思考：已关闭（直接回答，更快）"
            }
            onClick={toggleThinking}
            className={cn(
              "py-4",
              thinking
                ? // 激活态：浅蓝底 + 蓝色文字 + 文字/图标光晕。
                  // hover 要自己指定蓝色底色，否则 ghost 的 hover:bg-muted 会把蓝底盖掉
                  "[text-shadow:0_0_10px_rgba(56,189,248,0.55)] [&_svg]:drop-shadow-[0_0_6px_rgba(56,189,248,0.6)]  text-sky-500!"
                : "text-muted-foreground"
            )}
          >
            <BrainIcon />
            深度思考
          </InputGroupButton>

          {/* 联网搜索：同样是开关，留在工具行；用青绿与蓝色思考区分 */}
          <InputGroupButton
            type="button"
            size="md"
            disabled={disabled}
            aria-pressed={search}
            title={
              search
                ? "联网搜索：已开启（会注入检索资料，回答带 [n] 引用）"
                : "联网搜索：已关闭（只用训练数据作答）"
            }
            onClick={toggleSearch}
            className={cn(
              "py-4",
              search
                ? "[text-shadow:0_0_10px_rgba(45,212,191,0.55)] [&_svg]:drop-shadow-[0_0_6px_rgba(45,212,191,0.6)]  text-teal-500!"
                : "text-muted-foreground"
            )}
          >
            <GlobeIcon />
            联网搜索
          </InputGroupButton>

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
