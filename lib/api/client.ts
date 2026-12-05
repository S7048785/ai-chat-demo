/**
 * 传输层：后端基址、URL 拼接、JSON 请求、错误类型。
 *
 * 这一层不懂业务，只负责「把请求发出去、把错误统一成 ApiError」。
 * 具体端点封装在 chat.ts / oss.ts，业务代码只调那些具名方法，不在这里拼路径。
 */

/** 后端基址。不要在业务代码里硬编码 127.0.0.1:8000，统一走这里 */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000"
).replace(/\/+$/, "")

/** 把后端路径拼成绝对地址（SSE / multipart 这类需要裸 URL 的场景直接用） */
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

/** 从 FastAPI 的错误体里抽出可展示文案（detail 可能是字符串或校验错误数组） */
export async function readErrorDetail(res: Response): Promise<string> {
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
  return detail || `请求失败（${res.status}）`
}

/**
 * 普通 JSON 请求。默认按 JSON 收发，FormData 会自动跳过 Content-Type。
 *
 * 注意：SSE 端点和 multipart 上传不走这里（一个不能读完整响应体，一个要传 FormData），
 * 它们分别在 chat.ts / oss.ts 里用 apiUrl() 自己发。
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

  if (!res.ok) throw new ApiError(res.status, await readErrorDetail(res))

  // 204 / 空响应体：不当作错误，返回 undefined 交给调用方按需处理
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
