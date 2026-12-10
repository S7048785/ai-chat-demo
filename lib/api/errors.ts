/**
 * 统一错误类型。
 *
 * 后端所有非 2xx 都是 `{detail, code}`（FastAPI 全局 handler 产出），
 * 422 的 detail 是被压平过的数组。这里把它归一成一句可展示文案，
 * 调用方只需要 catch `ApiError`，不关心是哪个端点。
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/** 从 FastAPI 的错误体里抽出可展示文案；拿不到就用状态码兜底 */
export function detailOf(body: unknown, status: number): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (typeof detail === "string") return detail
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (item as { msg?: string }).msg ?? "")
      .filter((msg) => msg.length > 0)
    if (messages.length > 0) return messages.join("; ")
  }
  return `请求失败（${status}）`
}
