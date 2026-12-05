/**
 * 后端 API 的统一入口。业务代码 `import { api } from "@/lib/api"`，
 * 按资源调具名方法：`api.chat.listSessions()` / `api.oss.uploadImage(file)`。
 *
 * 端点路径、请求体全部封在这个目录里；组件和 store 里不出现
 * `fetch(...)`、`"/api/..."`、`JSON.stringify(...)`。
 *
 * 流式对话是例外：协议是 AI SDK 的 UI Message Stream，由 `DefaultChatTransport`
 * 直接请求 `apiUrl(...)`，客户端解析交给 `useChat`，不经过这里的封装。
 */

import { chatApi } from "./chat"
import { ossApi } from "./oss"

export const api = {
  chat: chatApi,
  oss: ossApi,
}

export { API_BASE_URL, ApiError, apiFetch, apiUrl } from "./client"
export type { HistoryMessage, SessionItem } from "./chat"
export type { UploadedImage } from "./oss"
