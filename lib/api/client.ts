/**
 * 生成客户端（Hey API）的运行时配置：基址 + 错误归一。
 *
 * 请求本身全部由 `lib/api/generated/` 里生成的 SDK 发出 —— 那个目录是**生成物**，
 * 不要手改；要改接口行为改后端，然后 `bun run gen:api` 重新生成。
 *
 * 这里只做两件生成器管不到的事：
 * 1. 基址来自环境变量（生成器不知道我们部署在哪）；
 * 2. 把后端的 `{detail, code}` 转成统一的 `ApiError`（生成器只认 OpenAPI 声明的错误形状）。
 */

import { client } from "./generated/client.gen"
import { ApiError, detailOf } from "./errors"

/** 后端基址。不要在业务代码里硬编码 127.0.0.1:8000，统一走这里 */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000"
).replace(/\/+$/, "")

/** 把后端路径拼成绝对地址（AG-UI 的 `HttpAgent` 需要裸 URL，不能走 SDK） */
export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`
}

// throwOnError：非 2xx 直接抛，省掉每个调用点都判一次 { data, error }
client.setConfig({ baseUrl: API_BASE_URL, throwOnError: true })

/**
 * 错误拦截器：`error` 是**已经解析过的响应体**（不是 Response），
 * 所以能直接读到 FastAPI 的 `detail`，替换成 ApiError 再抛出去。
 */
client.interceptors.error.use(
  (error, response) =>
    new ApiError(response?.status ?? 500, detailOf(error, response?.status ?? 500))
)
