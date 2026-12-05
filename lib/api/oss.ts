/**
 * OSS 上传端点。multipart 走裸 fetch（不经过 apiFetch），响应形状用 zod 兜一层。
 *
 * 后端契约：POST /api/oss/upload，字段名 `file`，成功 `{url, key}`，
 * 失败是统一错误体 `{detail, code}`（由 FastAPI 全局 handler 产出）。
 */

import { z } from "zod"

import { ApiError, apiUrl } from "./client"

const uploadResponseSchema = z.object({
  url: z.string(),
  key: z.string(),
})

export interface UploadedImage {
  url: string
  key: string
}

export const ossApi = {
  /** signal 用于取消：组件卸载 / 用户移除图片时中断在途上传 */
  async uploadImage(file: File, signal?: AbortSignal): Promise<UploadedImage> {
    const form = new FormData()
    form.append("file", file)

    const res = await fetch(apiUrl("/api/oss/upload"), { method: "POST", body: form, signal })
    const body: unknown = await res.json().catch(() => null)

    if (!res.ok) {
      // 后端把「格式不支持 / 超过 2MB」写在 detail 里，直接透给用户，别吞成通用文案
      const detail = (body as { detail?: unknown } | null)?.detail
      throw new ApiError(
        res.status,
        typeof detail === "string" ? detail : `上传失败（${res.status}）`
      )
    }

    const parsed = uploadResponseSchema.safeParse(body)
    if (!parsed.success) throw new ApiError(500, "上传响应格式异常")
    return parsed.data
  },
}
