"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { FileUIPart } from "ai"

import { api } from "@/lib/api"

/** 与后端白名单保持一致（backend/app/api/routes/oss.py） */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp"

/** 与后端 MAX_SIZE 保持一致：2MB。前端提前拦，避免白传一遍再被 400 */
export const MAX_IMAGE_SIZE = 2 * 1024 * 1024

/** 单条消息最多带几张图：太多会拖慢上传与模型请求，也超出界面一屏能看清的量 */
export const DEFAULT_MAX_IMAGES = 3

export type PendingImageStatus = "uploading" | "ready" | "failed"

export interface PendingImage {
  id: string
  /** 本地预览地址（object URL）：选完立刻显示，不等上传结果 */
  previewUrl: string
  mediaType: string
  filename: string
  status: PendingImageStatus
  /** 上传成功后的公网地址；未成功时为 null */
  url: string | null
  /** 失败原因（后端 detail 或网络错误） */
  error?: string
}

interface UseImageUploadOptions {
  maxSize?: number
  /** 单条消息的图片数量上限 */
  maxCount?: number
  /** 同时进行的上传数上限。选一堆图时不必把请求全打出去 */
  concurrency?: number
}

/**
 * 判断当前这批图片能不能发送：只要有图还在上传、或有任何一张失败，就不能发。
 *
 * 为什么失败也拦：失败的那张没有公网 url，不会被放进 attachments。
 * 如果放行，用户以为「图发出去了」，实际只发了文字——这种静默丢内容比报错更糟。
 */
function blockReasonOf(images: PendingImage[]): string | null {
  if (images.some((img) => img.status === "uploading")) return "图片还在上传，请稍候"
  if (images.some((img) => img.status === "failed")) return "有图片上传失败，请重试或移除后再发送"
  return null
}

/**
 * 待发送图片的上传编排：选文件 → 本地预览 → 上传 OSS → 产出可发送的 part。
 *
 * 行为约定：
 * - 选完立刻用 object URL 回显，上传在后台跑（并发上限 concurrency）；
 * - 失败的图片**保留**并标 `failed`（可点重试 / 移除），不静默删掉；
 * - **全部上传成功前不允许发送**（`blockedReason` 非空、`checkReady()` 返回原因）；
 * - 卸载时 abort 在途请求并 revoke 所有预览地址；
 * - 只有 `ready` 的图片会变成可发送的 `FileUIPart`。
 */
export function useImageUpload({
  maxSize = MAX_IMAGE_SIZE,
  maxCount = DEFAULT_MAX_IMAGES,
  concurrency = 3,
}: UseImageUploadOptions = {}) {
  const [images, setImages] = useState<PendingImage[]>([])
  /** 需要用户注意的提示：选文件被拒、发送被阻止等，与单张图的上传失败分开 */
  const [notice, setNotice] = useState<string | null>(null)

  // File 不适合放 state（不可序列化、也没人渲染它），按 id 单独存
  const files = useRef(new Map<string, File>())
  const controllers = useRef(new Map<string, AbortController>())
  // object URL 单独登记：删除 / 清空 / 卸载都从这一处 revoke，避免散落在三处漏掉或重复
  const previews = useRef(new Map<string, string>())
  // 卸载后不要再 setState。用对象包一层，cleanup 里拿局部引用，不直接碰 ref.current
  const alive = useRef({ alive: true })
  // 发送前的校验要读「最新」状态：闭包里的 images 可能落后于 ref
  const latest = useRef<PendingImage[]>([])

  useEffect(() => {
    latest.current = images
  }, [images])

  useEffect(() => {
    const holder = alive.current
    const controllerMap = controllers.current
    const fileMap = files.current
    const previewMap = previews.current

    holder.alive = true

    return () => {
      holder.alive = false
      for (const controller of controllerMap.values()) controller.abort()
      controllerMap.clear()
      fileMap.clear()
      for (const url of previewMap.values()) URL.revokeObjectURL(url)
      previewMap.clear()
    }
  }, [])

  const upload = useCallback(async (item: PendingImage) => {
    const file = files.current.get(item.id)
    if (!file) return

    const controller = new AbortController()
    controllers.current.set(item.id, controller)

    try {
      const { url } = await api.oss.uploadImage(file, controller.signal)
      if (!alive.current.alive) return
      setImages((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: "ready", url } : it))
      )
    } catch (err) {
      // 主动取消（移除 / 卸载）不算失败
      if (controller.signal.aborted || !alive.current.alive) return
      const message = err instanceof Error ? err.message : "上传失败，请稍后重试"
      setImages((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: "failed", error: message } : it))
      )
    } finally {
      controllers.current.delete(item.id)
    }
  }, [])

  /** 有并发上限的简单 worker pool：N 个 worker 抢同一个队列 */
  const startUploads = useCallback(
    (items: PendingImage[]) => {
      const queue = [...items]
      const worker = async () => {
        for (;;) {
          const next = queue.shift()
          if (!next) return
          await upload(next)
        }
      }
      void Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
    },
    [upload, concurrency]
  )

  /** 选文件入口：过滤 + 限数量 + 建预览 + 入列表 + 开始上传 */
  const addFiles = useCallback(
    (picked: File[]) => {
      const problems: string[] = []
      const maxMb = Math.round(maxSize / 1024 / 1024)

      // 先按格式/大小过滤，再按剩余额度截断——顺序反了会给出误导性的「已满」提示
      const valid: File[] = []
      for (const file of picked) {
        if (!file.type.startsWith("image/")) {
          problems.push(`只支持图片文件：${file.name}`)
          continue
        }
        if (file.size > maxSize) {
          problems.push(`图片不能超过 ${maxMb}MB：${file.name}`)
          continue
        }
        valid.push(file)
      }

      // 用 ref 而不是 state 算已用额度：同一 tick 里连续调用两次 addFiles 时，
      // state 还没提交，闭包里读到的是旧长度，会放过超额的那一批。
      const room = Math.max(0, maxCount - latest.current.length)
      const acceptedFiles = valid.slice(0, room)
      if (valid.length > acceptedFiles.length) {
        problems.push(`最多 ${maxCount} 张图片，已忽略 ${valid.length - acceptedFiles.length} 张`)
      }

      const accepted: PendingImage[] = acceptedFiles.map((file) => {
        const id = crypto.randomUUID()
        const previewUrl = URL.createObjectURL(file)
        files.current.set(id, file)
        previews.current.set(id, previewUrl)
        return {
          id,
          previewUrl,
          mediaType: file.type,
          filename: file.name,
          status: "uploading",
          url: null,
        }
      })

      setNotice(problems.length > 0 ? problems.join("；") : null)
      if (accepted.length === 0) return

      // 立刻同步 ref，供同 tick 的下一次调用计算额度、以及发送前的校验
      latest.current = [...latest.current, ...accepted]
      setImages((prev) => [...prev, ...accepted])
      startUploads(accepted)
    },
    [maxSize, maxCount, startUploads]
  )

  const remove = useCallback((id: string) => {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    files.current.delete(id)

    const previewUrl = previews.current.get(id)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previews.current.delete(id)

    latest.current = latest.current.filter((img) => img.id !== id)
    setImages((prev) => prev.filter((img) => img.id !== id))
  }, [])

  /** 失败重试：保留原来的预览，重新走一次上传 */
  const retry = useCallback(
    (id: string) => {
      const item = latest.current.find((img) => img.id === id)
      if (!item || !files.current.has(id)) return

      const pending: PendingImage = { ...item, status: "uploading", error: undefined }
      latest.current = latest.current.map((it) => (it.id === id ? pending : it))
      setImages((prev) => prev.map((it) => (it.id === id ? pending : it)))
      startUploads([pending])
    },
    [startUploads]
  )

  /** 发送成功后 / 手动清空：abort 在途、revoke 预览、清列表 */
  const reset = useCallback(() => {
    for (const controller of controllers.current.values()) controller.abort()
    controllers.current.clear()
    files.current.clear()
    for (const url of previews.current.values()) URL.revokeObjectURL(url)
    previews.current.clear()

    latest.current = []
    setImages([])
    setNotice(null)
  }, [])

  /**
   * 发送前的守卫：读 ref 里的最新状态，不依赖渲染时的派生值。
   * 返回阻止原因，null 表示可以发。连续点击 / 状态刚切换的竞态都能拦住。
   */
  const checkReady = useCallback((): string | null => blockReasonOf(latest.current), [])

  /** 渲染用的阻止原因（与 checkReady 同源，只是数据来自 state） */
  const blockedReason = useMemo(() => blockReasonOf(images), [images])

  /** 可发送的附件：只有上传成功（ready）的才算 */
  const attachments = useMemo<FileUIPart[]>(
    () =>
      images.flatMap((img) =>
        img.status === "ready" && img.url
          ? [
              {
                type: "file" as const,
                mediaType: img.mediaType,
                filename: img.filename,
                url: img.url,
              },
            ]
          : []
      ),
    [images]
  )

  return {
    images,
    notice,
    blockedReason,
    attachments,
    maxCount,
    atLimit: images.length >= maxCount,
    uploading: images.some((img) => img.status === "uploading"),
    failedCount: images.filter((img) => img.status === "failed").length,
    addFiles,
    remove,
    retry,
    reset,
    checkReady,
    /** 发送被拦下时把原因显示出来 */
    warn: useCallback((message: string) => setNotice(message), []),
    clearNotice: useCallback(() => setNotice(null), []),
  }
}
