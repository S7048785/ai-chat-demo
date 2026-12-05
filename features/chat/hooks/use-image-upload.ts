"use client"

import { useCallback, useMemo, useState } from "react"
import type { FileUIPart } from "ai"

import { api } from "@/lib/api"
import { DEFAULT_MAX_IMAGES, MAX_IMAGE_SIZE } from "../constants"
import { selectImages, useDraftStore } from "../stores/pending-draft-store"
import type { PendingImage } from "../types"

interface UploadRegistry {
  /** id → 原始 File（重试上传要用；不可序列化，不进 store） */
  files: Map<string, File>
  /** id → 在途请求 */
  controllers: Map<string, AbortController>
  /** id → object URL（统一从这里 revoke） */
  previews: Map<string, string>
}

/**
 * 上传资源登记表放模块级，并用 globalThis 兜住 HMR 重建。
 *
 * 为什么不能跟着组件走：`ChatWorkspace` 挂了 key={threadId}，切换会话就会卸载重建。
 * 如果这些资源随组件销毁，切走的会话里正在上传的图会被 abort 成死状态，
 * 回来时既没有结果也没法重试。图片的**展示状态**在 draft store（跨组件），
 * **不可序列化的资源**（File / controller / object URL）在这里，两者靠 id 对应。
 */
const registry: UploadRegistry = ((
  globalThis as { __chatUploadRegistry?: UploadRegistry }
).__chatUploadRegistry ??= {
  files: new Map(),
  controllers: new Map(),
  previews: new Map(),
})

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

interface UseImageUploadOptions {
  maxSize?: number
  /** 单条消息的图片数量上限 */
  maxCount?: number
  /** 同时进行的上传数上限。选一堆图时不必把请求全打出去 */
  concurrency?: number
}

/**
 * 待发送图片的上传编排：选文件 → 本地预览 → 上传 OSS → 产出可发送的 part。
 *
 * 状态按 draftKey 存在 `useDraftStore`，**切换会话不丢、上传继续**；
 * 只有「提示文案」是组件本地状态（切走就没了，但失败本身记在图片状态里，回来仍会提示）。
 *
 * 行为约定：
 * - 选完立刻用 object URL 回显，上传在后台跑（并发上限 concurrency）；
 * - 失败的图片**保留**并标 `failed`（可点重试 / 移除），不静默删掉；
 * - **全部上传成功前不允许发送**（`blockedReason` 非空、`checkReady()` 返回原因）；
 * - object URL 只在「移除 / 发送清空」时 revoke —— 切换会话不 revoke，否则回来预览是白的。
 */
export function useImageUpload(
  draftKey: string,
  { maxSize = MAX_IMAGE_SIZE, maxCount = DEFAULT_MAX_IMAGES, concurrency = 3 }: UseImageUploadOptions = {}
) {
  const images = useDraftStore(selectImages(draftKey))
  /**
   * 提示：选文件被拒、发送被阻止等。
   *
   * 带上 draftKey 一起存，而不是裸字符串：draftKey 变了（同一实例换了 prop，
   * 不一定重新挂载）时旧会话的提示不该跟着跑到新会话里。
   * 渲染期用 `notice?.draftKey === draftKey` 判断，不需要 effect 去清。
   */
  const [noticeState, setNoticeState] = useState<{ draftKey: string; text: string } | null>(null)
  const showNotice = useCallback(
    (text: string | null) => setNoticeState(text ? { draftKey, text } : null),
    [draftKey]
  )
  const notice = noticeState?.draftKey === draftKey ? noticeState.text : null

  /**
   * 写图片列表。走 store 的 setImages 而不是组件 state：
   * 上传可能在组件卸载之后才完成（用户切走了），这时仍要把结果写回对应会话。
   */
  const updateImages = useCallback(
    (updater: (prev: PendingImage[]) => PendingImage[]) =>
      useDraftStore.getState().setImages(draftKey, updater),
    [draftKey]
  )

  /** 读最新列表（额度计算、发送前校验都要最新的，不能用渲染时的闭包快照） */
  const readImages = useCallback(
    () => useDraftStore.getState().images[draftKey] ?? [],
    [draftKey]
  )

  const upload = useCallback(
    async (item: PendingImage) => {
      const file = registry.files.get(item.id)
      if (!file) return

      const controller = new AbortController()
      registry.controllers.set(item.id, controller)

      try {
        const { url } = await api.oss.uploadImage(file, controller.signal)
        updateImages((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: "ready", url } : it)))
      } catch (err) {
        // 主动取消（移除 / 发送清空）不算失败
        if (controller.signal.aborted) return
        const message = err instanceof Error ? err.message : "上传失败，请稍后重试"
        updateImages((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, status: "failed", error: message } : it))
        )
      } finally {
        registry.controllers.delete(item.id)
      }
    },
    [updateImages]
  )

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

      // 额度按 store 里的最新数量算：同一 tick 连续调用两次也不会超额
      const room = Math.max(0, maxCount - readImages().length)
      const acceptedFiles = valid.slice(0, room)
      if (valid.length > acceptedFiles.length) {
        problems.push(`最多 ${maxCount} 张图片，已忽略 ${valid.length - acceptedFiles.length} 张`)
      }

      const accepted: PendingImage[] = acceptedFiles.map((file) => {
        const id = crypto.randomUUID()
        const previewUrl = URL.createObjectURL(file)
        registry.files.set(id, file)
        registry.previews.set(id, previewUrl)
        return {
          id,
          previewUrl,
          mediaType: file.type,
          filename: file.name,
          status: "uploading",
          url: null,
        }
      })

      showNotice(problems.length > 0 ? problems.join("；") : null)
      if (accepted.length === 0) return

      updateImages((prev) => [...prev, ...accepted])
      startUploads(accepted)
    },
    [maxSize, maxCount, readImages, updateImages, startUploads, showNotice]
  )

  const remove = useCallback(
    (id: string) => {
      registry.controllers.get(id)?.abort()
      registry.controllers.delete(id)
      registry.files.delete(id)

      const previewUrl = registry.previews.get(id)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      registry.previews.delete(id)

      updateImages((prev) => prev.filter((img) => img.id !== id))
    },
    [updateImages]
  )

  /** 失败重试：保留原来的预览，重新走一次上传 */
  const retry = useCallback(
    (id: string) => {
      const target = readImages().find((img) => img.id === id)
      if (!target || !registry.files.has(id)) return

      const pending: PendingImage = { ...target, status: "uploading", error: undefined }
      updateImages((prev) => prev.map((it) => (it.id === id ? pending : it)))
      startUploads([pending])
    },
    [readImages, updateImages, startUploads]
  )

  /**
   * 发送成功后清空本会话的图片：abort 在途、revoke object URL、从 store 移除。
   * 只处理**当前 draftKey 的**图片，不能误伤其他会话正在传的图。
   */
  const reset = useCallback(() => {
    for (const img of readImages()) {
      registry.controllers.get(img.id)?.abort()
      registry.controllers.delete(img.id)
      registry.files.delete(img.id)

      const previewUrl = registry.previews.get(img.id)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      registry.previews.delete(img.id)
    }

    useDraftStore.getState().clearImages(draftKey)
    showNotice(null)
  }, [draftKey, readImages, showNotice])

  /**
   * 发送前的守卫：读 store 里的最新状态，不依赖渲染时的派生值。
   * 返回阻止原因，null 表示可以发。连续点击 / 状态刚切换的竞态都能拦住。
   */
  const checkReady = useCallback((): string | null => blockReasonOf(readImages()), [readImages])

  /** 渲染用的阻止原因（与 checkReady 同源，只是数据来自订阅到的 state） */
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
    warn: showNotice,
    clearNotice: useCallback(() => showNotice(null), [showNotice]),
  }
}
