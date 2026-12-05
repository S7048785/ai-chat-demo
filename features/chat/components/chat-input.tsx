"use client"

import { useEffect, useRef, useState } from "react"
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react"
import type { FileUIPart } from "ai"
import { z } from "zod"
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
  XIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { apiUrl } from "@/lib/api-client"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useDraftStore } from "../stores/pending-draft-store"
import { useModelOptionsStore } from "../stores/model-options-store"

/** 与后端 OSS 路由的白名单保持一致（backend/app/api/routes/oss.py，待实现） */
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp"

/** 与后端 MAX_SIZE 保持一致：2MB。前端提前拦，避免白传一遍再被 400 */
const MAX_SIZE = 2 * 1024 * 1024

/**
 * /api/oss/upload 的响应校验：成功是 { url, key }，失败是 { error }。
 * 这个端点走 multipart，FastAPI 侧没有 TS 类型可用，所以用 fetch + zod 校验响应。
 */
const uploadResponseSchema = z.union([
  z.object({ url: z.string(), key: z.string() }),
  z.object({ error: z.string() }),
])

type PendingImage = {
  id: string
  /** 本地预览地址（object URL）：选完立刻显示，不等上传结果 */
  previewUrl: string
  mediaType: string
  filename: string
  /** 上传成功后的公网地址；null = 还在上传中，此时禁止发送 */
  url: string | null
}

/**
 * 输入框：参考 shadcn AI Elements 的 chat-example 形态——
 * 多行 textarea + 底部工具行（图片上传 / 发送）。
 *
 * - Enter 发送，Shift+Enter 换行。
 * - 草稿按 draftKey 存到 zustand store（每会话独立），切换会话后回来能恢复；
 *   发送时清空该会话草稿。
 * - 图片：选完立即用 object URL 本地回显，同时上传 OSS；全部上传成功才允许发送，
 *   发送时只把 OSS 公网 url 交给 AI SDK（不传 base64，避免请求体膨胀）。
 *   待发送图片不跨会话持久化——object URL 生命周期绑在当前挂载上，切会话即失效。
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

  const [images, setImages] = useState<PendingImage[]>([])
  const [error, setError] = useState<string | null>(null)

  // 卸载清理要读「最新」的图片列表：用 effect 同步 ref，避免闭包里拿到初始空数组
  const imagesRef = useRef<PendingImage[]>([])
  useEffect(() => {
    imagesRef.current = images
  }, [images])

  useEffect(() => {
    return () => {
      // 组件卸载（如切换会话）时释放本地预览地址，避免内存泄漏
      for (const img of imagesRef.current) URL.revokeObjectURL(img.previewUrl)
    }
  }, [])

  const uploading = images.some((img) => img.url === null)
  const canSend = (draft.trim().length > 0 || images.length > 0) && !disabled && !uploading

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((img) => img.id === id)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((img) => img.id !== id)
    })
  }

  const uploadOne = async (img: PendingImage, file: File) => {
    const form = new FormData()
    form.append("file", file)

    try {
      const res = await fetch(apiUrl("/api/oss/upload"), { method: "POST", body: form })
      const parsed = uploadResponseSchema.safeParse(await res.json())
      if (!parsed.success) throw new Error("上传失败，请稍后重试")
      if ("error" in parsed.data) throw new Error(parsed.data.error)
      if (!res.ok) throw new Error("上传失败，请稍后重试")

      // 成功后写回公网 url；previewUrl 继续用，避免缩略图闪一下
      const { url } = parsed.data
      setImages((prev) => prev.map((it) => (it.id === img.id ? { ...it, url } : it)))
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传失败，请稍后重试")
      removeImage(img.id)
    }
  }

  const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    // 清空 value：否则同一张图第二次选择不会触发 change
    e.target.value = ""
    if (picked.length === 0) return

    setError(null)

    const tasks: { img: PendingImage; file: File }[] = []
    for (const file of picked) {
      if (!file.type.startsWith("image/")) {
        setError(`只支持图片文件：${file.name}`)
        continue
      }
      if (file.size > MAX_SIZE) {
        setError(`图片不能超过 2MB：${file.name}`)
        continue
      }
      tasks.push({
        img: {
          id: crypto.randomUUID(),
          previewUrl: URL.createObjectURL(file),
          mediaType: file.type,
          filename: file.name,
          url: null,
        },
        file,
      })
    }
    if (tasks.length === 0) return

    setImages((prev) => [...prev, ...tasks.map((t) => t.img)])
    // 并发上传：单张失败只移除它自己，不影响其他图片
    for (const { img, file } of tasks) void uploadOne(img, file)
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!canSend) return

    const files: FileUIPart[] = []
    for (const img of images) {
      if (img.url) {
        files.push({
          type: "file",
          mediaType: img.mediaType,
          filename: img.filename,
          url: img.url,
        })
      }
    }

    onSubmit(draft.trim(), files)
    clearDraft(draftKey)
    for (const img of images) URL.revokeObjectURL(img.previewUrl)
    setImages([])
    setError(null)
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
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={handleFiles}
      />

      <InputGroup className="">
        {/* 待发送图片预览：上传中盖一层 loading，右上角可移除 */}
        {images.length > 0 && (
          <div className="flex w-full flex-wrap gap-2 px-2.5 pt-2">
            {images.map((img) => (
              <div
                key={img.id}
                className="relative size-16 overflow-hidden rounded-md border border-border bg-muted"
              >
                <img
                  src={img.previewUrl}
                  alt={img.filename}
                  className="size-full object-cover"
                />
                {img.url === null && (
                  <div className="absolute inset-0 grid place-items-center bg-background/60">
                    <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeImage(img.id)}
                  aria-label={`移除图片 ${img.filename}`}
                  className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-background/85 text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {error && <p className="w-full px-2.5 pt-1 text-xs text-destructive">{error}</p>}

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
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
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
