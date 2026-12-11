# 前后端契约（最容易出错的地方）

> 由 `AGENTS.md` 第四节索引。改接口、加字段、动前端请求前先读这里。
> 每一条都是踩过的坑，不是风格偏好。

1. **前端不经过 Next 转发**：`lib/api/client.ts` 里 `API_BASE_URL` 默认 `http://127.0.0.1:8000`，
   可用 `NEXT_PUBLIC_API_BASE_URL` 覆盖。**业务代码只调 `api.chat.*` / `api.oss.*`**，
   不出现 `fetch(...)`、`"/api/..."`、`JSON.stringify(...)`——端点路径只出现在生成物里。
2. **类型不手写**：`SessionItem` / `HistoryMessage` 等全部由 `bun run gen:api`
   （`backend/scripts/export_openapi.py` → Hey API）从后端 OpenAPI 生成到 `lib/api/generated/`。
   **改了后端接口就重新生成**，不要手改生成物；生成物进版本库，接口变更可 diff。
   `features/chat/types.ts` 只 re-export 契约类型，渲染模型是本地的 `ChatMessage` / `ChatPart`。
3. **流式端点不走生成的 SDK**：SSE 无法用 JSON 契约表达，后端也没把它写进 OpenAPI
   （`include_in_schema=False`）。这是**前端唯一手写的请求**：`lib/stream-chat.ts`
   直接 `fetch` `POST /api/ai/chat-stream/{thread_id}`，body 是纯数据
   `{text, images, thinking, search}`，响应是五种 SSE 帧（事件模型见 `backend/app/ai/events/`，
   帧编码见 `backend/app/ai/stream.py`）。
   `done` 就是终止帧，没有 `[DONE]` 哨兵；没收到终态帧就断流按失败处理。
   **会话记忆在后端**：只发本轮这一条 user 消息，历史由 checkpointer 续。
4. **CORS 必须显式列 origin**：`CORS_ORIGINS`（逗号分隔，默认 `localhost:3000` / `127.0.0.1:3000`），
   不能用 `*`——开了 `allow_credentials` 时通配符会被浏览器拒绝。
5. **错误响应形状**：统一 `{"detail": "...", "code": "..."}`，`detail` 恒为可展示字符串（422 已被压平），
   前端 `ApiError` 直接读 `detail`。
