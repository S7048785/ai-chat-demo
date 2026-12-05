/**
 * 后端 API 的统一入口。业务代码 `import { api } from "@/lib/api"`，
 * 按资源调具名方法：`api.chat.listSessions()` / `api.oss.uploadImage(file)`。
 *
 * 端点路径、请求体、SSE 协议全部封在这个目录里；组件和 store 里不出现
 * `fetch(...)`、`"/api/..."`、`JSON.stringify(...)`。
 *
 * 需要裸 URL 的极少数场景（比如将来直接挂 <audio src>）才用 apiUrl()。
 */

import { chatApi } from "./chat"
import { ossApi } from "./oss"

export const api = {
  chat: chatApi,
  oss: ossApi,
}

export { API_BASE_URL, ApiError, apiFetch, apiUrl } from "./client"
export type {
  ChatStreamEvent,
  HistoryMessage,
  SessionItem,
  StreamMessageInput,
} from "./chat"
export type { UploadedImage } from "./oss"
