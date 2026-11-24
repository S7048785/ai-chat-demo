import { Hono } from "hono"

import { OssService } from "@/server/api/services/oss"

/**
 * OSS 相关的路由（挂载在 /api/oss 下）。
 *
 * 路由层职责：接请求 → 解析 → 校验 → 调 service → 返回，不写业务逻辑。
 *
 * 注意：为了 Hono RPC 类型推导，路由必须用链式写法（post 返回值携带 Schema）。
 */
export const ossRoutes = new Hono()

/** 允许的图片扩展名白名单，避免任意文件类型被当图片上传 */
const ALLOWED_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"])

/** 单文件大小上限：2MB（单位字节） */
const MAX_SIZE = 2 * 1024 * 1024

/**
 * POST /api/oss/upload —— 上传一张图片文件（multipart/form-data），返回公开访问 URL。
 *
 * 请求：FormData，字段名为 file（例如 <input type="file" name="file">）。
 */
ossRoutes.post("/upload", async (c) => {
  const body = await c.req.parseBody()
  const file = body.file

  // 校验：必须有 file 字段，且是文件对象（string 说明没传文件）
  if (!file || typeof file === "string") {
    return c.json({ error: "缺少文件字段 file" }, 400)
  }

  // 从原始文件名取扩展名，并做白名单校验
  const ext = (file.name.split(".").pop() ?? "").toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    return c.json({ error: `不支持的图片格式：.${ext}` }, 400)
  }

  // 校验文件大小：不能超过 2MB
  if (file.size > MAX_SIZE) {
    return c.json({ error: "文件大小不能超过 2MB" }, 400)
  }

  // 文件内容 → Buffer
  const buffer = Buffer.from(await file.arrayBuffer())

  // 对象名：年/月/日/uuid.<ext>
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  const uuid = Math.random().toString(36).slice(2, 10)
  const key = `${y}/${m}/${d}/${uuid}.${ext}`

  try {
    const url = await OssService.uploadImage(key, buffer)
    return c.json({ url, key })
  } catch (err) {
    console.error("[oss] upload failed:", err)
    return c.json({ error: "上传失败，请检查 OSS 配置或稍后重试" }, 500)
  }
})
