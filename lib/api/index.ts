/**
 * 后端 API 的统一入口。业务代码 `import { api } from "@/lib/api"`，
 * 按资源调具名方法：`api.chat.listSessions()` / `api.oss.uploadImage(file)`。
 *
 * **这里不手写请求**：端点、参数、响应类型全部来自 `generated/`（Hey API 由后端
 * OpenAPI 生成）。本文件只做三件事：把 SDK 的形状收窄成业务的参数顺序、统一打开
 * `throwOnError`、把响应体从 `{ data, request, response }` 里取出来。
 *
 * 流式对话是例外：协议是 AG-UI（SSE），JSON SDK 表达不了，后端也没把它写进
 * OpenAPI；由 `features/chat/hooks/use-agui-chat.ts` 的 `HttpAgent` 直接请求
 * `apiUrl("/api/ai/agent")`。
 */

import {
  batchDeleteSessions as batchDeleteSessionsSdk,
  deleteSession as deleteSessionSdk,
  getMessages as getMessagesSdk,
  listSessions as listSessionsSdk,
  uploadImage as uploadImageSdk,
} from "./generated"
import type {
  BatchDeleteResponse,
  DeleteSessionResponse,
  HistoryResponse,
  OssUploadResponse,
  SessionListResponse,
} from "./generated"

export const api = {
  chat: {
    /** 会话列表（侧边栏） */
    listSessions: async (signal?: AbortSignal): Promise<SessionListResponse> =>
      (await listSessionsSdk({ throwOnError: true, signal })).data,

    /** 某个会话的历史消息（切换会话回显） */
    getMessages: async (threadId: string, signal?: AbortSignal): Promise<HistoryResponse> =>
      (await getMessagesSdk({ path: { thread_id: threadId }, throwOnError: true, signal })).data,

    /** 删除单个会话（清单 + 对话历史） */
    deleteSession: async (threadId: string): Promise<DeleteSessionResponse> =>
      (await deleteSessionSdk({ path: { thread_id: threadId }, throwOnError: true })).data,

    /** 批量删除会话 */
    batchDeleteSessions: async (threadIds: string[]): Promise<BatchDeleteResponse> =>
      (await batchDeleteSessionsSdk({ body: { threadIds }, throwOnError: true })).data,
  },

  oss: {
    /** 上传一张图片，返回公网 url；signal 用于用户移除图片时中断在途上传 */
    uploadImage: async (file: File, signal?: AbortSignal): Promise<OssUploadResponse> =>
      (await uploadImageSdk({ body: { file }, throwOnError: true, signal })).data,
  },
}

export type {
  DateCardProps,
  HistoryMessage,
  SessionItem,
  TokenUsage,
  UiPart,
  UiProps,
} from "./generated"
export { API_BASE_URL, apiUrl } from "./client"
// detailOf 也转出去：手写的 SSE 端点（stream-chat）要用它把错误体压成文案
export { ApiError, detailOf } from "./errors"
