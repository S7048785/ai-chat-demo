/**
 * 后端 API 客户端（浏览器 → Python/FastAPI）。
 *
 * 与旧 Hono RPC 的区别：FastAPI 没有可被 TS 推导的 AppType，
 * 所以这里退化成「薄 fetch 封装 + 调用方声明响应类型」。
 * 响应类型集中在 features/chat/types.ts，与后端 Pydantic schema 一一对应。
 *
 * 跨域：前端（3000）直连后端（8000），FastAPI 侧用 CORSMiddleware 放行，
 * 配置在 backend/app/core/config.py 的 cors_origins。
 */

/** 后端基址。不要在业务代码里硬编码 127.0.0.1:8000，统一走这里 */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000"
).replace(/\/+$/, "")

/** 把后端路径拼成绝对地址（流式端点、multipart 上传等需要原始 URL 的场景直接用） */
export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`
}

/** 非 2xx 响应统一抛这个，调用方需要区分状态码时读 status */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/**
 * 普通 JSON 请求。默认按 JSON 收发，FormData 会自动跳过 Content-Type。
 *
 * 注意：/api/ai/chat-stream/* 是 SSE 流式响应，不走这里
 * （apiFetch 会读完整响应体，破坏 useChat 的流式协议），
 * 那边用 apiUrl() 拼地址交给 DefaultChatTransport。
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body && !isForm ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  })

  if (!res.ok) {
    // FastAPI 的错误体是 { detail: string | ValidationError[] }，尽量取出可读文案
    const detail = await res
      .clone()
      .json()
      .then((body: unknown) => {
        const d = (body as { detail?: unknown } | null)?.detail
        if (typeof d === "string") return d
        if (Array.isArray(d)) return d.map((it) => (it as { msg?: string }).msg ?? "").join("; ")
        return null
      })
      .catch(() => null)
    throw new ApiError(res.status, detail || `请求失败（${res.status}）`)
  }

  // 204 / 空响应体：不当作错误，返回 undefined 交给调用方按需处理
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
