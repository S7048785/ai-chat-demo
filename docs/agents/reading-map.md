# 改哪里先读哪篇

> 由 `AGENTS.md` 第五节索引。接到任务先在这张表里定位，再动手。
> 标「历史实现」的文档对应的是 Hono/TS 时期的代码，代码已删，只作结构参考；
> 标「仍然有效」的说明结论没过期。

| 要改什么                                          | 先读                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| 后端目录结构、启动、契约同步                      | `backend/README.md`、`docs/fastapi-backend.md`                                |
| 前后端契约与迁移进度对照                          | `docs/fastapi-backend.md`                                                     |
| 生成 SDK（改接口后要做什么）                      | `openapi-ts.config.ts` + `backend/scripts/export_openapi.py`                  |
| 前端流式（SSE 协议）                              | `features/chat/lib/stream-chat.ts`、`backend/app/ai/stream.py`                |
| AI 域设计（agent 怎么搭）                         | `docs/ai-architecture.md`（**Hono/TS 时期记录，代码已删，结构思路参考**）     |
| 会话契约（UIMessage、thread_id、thinking/search） | `docs/ai-chat-contract.md`（**「不要发全量 messages」仍然有效**）             |
| 模型 / 端点 / 联网 / 思考                         | `docs/agents/hard-rules.md` 第三节 + `docs/ai-model-rules.md`（**规则仍然有效**） |
| agent middleware / 会话记忆 / 图片上传            | `docs/ai-middleware.md`、`docs/ai-memory.md`、`docs/ai-images.md`（历史实现） |
| 思考链渲染（前端折叠块）                          | `docs/ai-reasoning.md`（**前端部分仍然有效**）                                |
