# FastAPI 后端（本分支）

本分支 `feat/fastapi-backend` 把后端从 Hono（TypeScript，跑在 Next.js catch-all 路由里）
换成 Python + FastAPI（独立进程）。**与 master 的 Hono 实现互不打扰、永不合并。**

对话主链路已打通：SQLite 会话清单 + LangGraph checkpointer 记忆 + DeepSeek 流式 +
OSS 图片上传。前端**不再用 AI SDK 的 useChat**，改为手写 fetch + SSE 解析。

## 一、进程与链路

```
浏览器 (localhost:3000)
  │
  ├── 页面 / SSR ────────────────► Next.js  :3000
  │
  └── fetch / SSE ───────────────► FastAPI  :8000   ← 直连，不走 Next 转发
                                      CORS 放行 3000
```

- 前端通过 `NEXT_PUBLIC_API_BASE_URL`（默认 `http://127.0.0.1:8000`）直连后端。
- 没有 Next rewrites，也没有 `/api` 路由文件。
- 两个进程都要起，只起一个会表现为「页面能开、请求全挂」。

## 二、目录与职责

| 位置 | 职责 |
|---|---|
| `app/main.py` | 应用工厂：日志 → CORS → 异常 → 挂路由；lifespan 管 SQLite 初始化与关闭 |
| `app/core/config.py` | 唯一配置来源（pydantic-settings），读仓库根 `.env` |
| `app/core/db.py` | sessions 库的短连接与建表 |
| `app/core/logging.py` | 统一日志格式，接管 uvicorn logger |
| `app/exceptions.py` | `AppError` + 三个 handler，统一错误形状 `{detail, code}` |
| `app/api/router.py` | `include_router` 汇总 |
| `app/api/routes/meta.py` | `/health`、`/echo` |
| `app/api/routes/chat.py` | 会话 CRUD + SSE 流式对话（**SSE 编码只在这里**） |
| `app/api/routes/oss.py` | multipart 上传，白名单 + 2MB 上限 |
| `app/api/schemas/chat.py` | 前后端契约（Pydantic） |
| `app/services/session_store.py` | 会话清单 CRUD（sqlite3） |
| `app/services/chat.py` | agent 调用、流式事件产出、历史读写 |
| `app/services/oss.py` | OSS v2 上传 + 公网 url 拼装 |
| `app/ai/model.py` | ChatDeepSeek（固定 deepseek + 百炼端点） |
| `app/ai/agent.py` | `create_agent`：model + middleware + checkpointer + context_schema，惰性单例 |
| `app/ai/checkpointer.py` | AsyncSqliteSaver 单例（`data/checkpoints.sqlite`） |
| `app/ai/middleware/model_options.py` | 按 context 覆盖 `enable_thinking` / `enable_search` |
| `app/ai/prompts.py` | system prompt（**未接入**，与 TS 版一致） |

## 三、数据层

两个 SQLite 文件，都在仓库根 `data/`（已被 `.gitignore` 忽略）：

| 文件 | 内容 | 访问方式 |
|---|---|---|
| `data/sessions.sqlite` | `sessions(thread_id, title, updated_at)` | `sqlite3` 短连接（每次操作开关） |
| `data/checkpoints.sqlite` | LangGraph 的 `checkpoints` / `writes` 表 | `aiosqlite` 长连接 + `AsyncSqliteSaver` |

**为什么分开**：两个独立连接并发写同一文件会 `SQLITE_BUSY`，schema 边界也混乱。
**为什么 sessions 用短连接**：sqlite3 连接不能跨线程共享，而 FastAPI 同步函数跑在线程池里。

实测：Python 的 `AsyncSqliteSaver` 能直接读 TS 版（`@langchain/langgraph-checkpoint-sqlite`）
写的旧 checkpoint，格式互通，**旧会话切换过去历史照常显示**。

## 四、SSE 协议（自定义，不是 AI SDK 的）

`POST /api/ai/chat-stream/{thread_id}`，请求体 JSON：

```json
{ "text": "你好", "images": ["https://.../a.png"], "thinking": true, "search": false }
```

响应 `text/event-stream`，每帧 `data: {json}` + 空行：

| type | 载荷 | 说明 |
|---|---|---|
| `reasoning-delta` | `{delta}` | 思考链增量（模型 `enable_thinking=true` 时才有） |
| `text-delta` | `{delta}` | 正文增量 |
| `done` | `{usage}` | 结束，带用量；`usage` 可能为 null |
| `error` | `{detail}` | 流开始后的错误（此时 HTTP 已是 200） |

前端解析在 `lib/api/sse.ts`（`readSseData`）+ `lib/api/chat.ts`（`streamMessage` 拼 URL、发请求、
JSON.parse 成事件）。不用 AI SDK 后，`useChat` 换成了 `ChatWorkspace` 自己维护的 `messages` 数组。

## 五、为什么不用 `langchain-vercel-ai-sdk-adapter`

查过也实测过（0.2.0，2026-04 发布，Alpha，个人维护，0 star）：

```
总帧数: 5
含 reasoning 字样: False
含 thinking 字样: False
帧序列: start → text-start → text-delta → text-end → finish
usage: {"inputTokens": 0, "outputTokens": 0}
```

三个硬伤：

1. **思考链被丢弃**。README 自己写着 "Thought block filtering — Skips thinking blocks,
   only emitting text content"。实测模型这一轮确实产出了 reasoning，但输出里一个 reasoning
   事件都没有 —— 前端的 `Trace` / `ReasoningLine` 会变成死代码。
2. **usage 恒为 0**。它不读 `usage_metadata`，而项目判断「联网是否生效」靠的就是
   `prompt_tokens`（见 `docs/ai-model-rules.md` 第三节），这条诊断能力直接没了。
3. **协议是 AI SDK 5.0**，且只有文本通道；项目是 `ai@7`，图片/附件 part 也没有。

**但保留切换路径**：前端 `ai` / `@ai-sdk/react` 依赖没删，服务端的 SSE 编码集中在
`routes/chat.py::_stream` 一个函数里。等这个包（或官方方案）支持 reasoning + usage 后，
换成它的 `to_ui_message_stream` 并把前端换成 `useChat`，业务组件不用动。

## 六、契约（全部已实现）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/health` | GET | 探活 |
| `/api/echo` | POST | 回显，验证 POST 通路 |
| `/api/ai/sessions` | GET | 会话列表 `{sessions:[{thread_id,title,updated_at}]}` |
| `/api/ai/sessions/{thread_id}/messages` | GET | 历史 `{messages:[{role,content,images,reasoning}]}` |
| `/api/ai/sessions/{thread_id}` | DELETE | 单删（清单 + checkpoint） |
| `/api/ai/sessions/batch-delete` | POST | 批删，请求体 `{threadIds:[...]}` |
| `/api/ai/chat-stream/{thread_id}` | POST | SSE 流式对话 |
| `/api/oss/upload` | POST | multipart 上传，返回 `{url,key}` |

模型定义见 `app/api/schemas/chat.py`，前端对应 `features/chat/types.ts`。

## 七、与旧实现的对照

| 旧文件（master，已删） | 现在的位置 | 状态 |
|---|---|---|
| `server/api/index.ts` | `app/main.py` + `app/api/router.py` | ✅ |
| `server/api/routes/ai.ts` | `app/api/routes/chat.py` | ✅ |
| `server/api/routes/oss.ts` | `app/api/routes/oss.py` | ✅ |
| `server/api/schemas/ai.ts`（zod） | `app/api/schemas/chat.py`（Pydantic） | ✅ |
| `server/api/services/ai.ts` | `app/services/chat.py` | ✅ |
| `server/api/services/oss.ts`（ali-oss） | `app/services/oss.py`（alibabacloud-oss-v2） | ✅ |
| `server/api/services/session-store.ts`（better-sqlite3） | `app/services/session_store.py`（sqlite3） | ✅ |
| `server/api/ai/agent.ts` | `app/ai/agent.py` + `model.py` | ✅ |
| `server/api/ai/checkpointer.ts` | `app/ai/checkpointer.py`（AsyncSqliteSaver） | ✅ |
| `server/api/ai/middleware/model-options.ts` | `app/ai/middleware/model_options.py` | ✅ |
| `server/api/ai/middleware/model-max-limit.ts` | — | ❌ 未实现（master 上一提交已从链上摘掉） |
| `server/api/ai/prompts/system.ts` | `app/ai/prompts.py` | ✅ 常量保留，未接入 |

## 八、旧文档怎么读

`docs/ai-*.md`、`deepseek-*.md`、`langchain-initChatModel.md` 等都是 Hono/TS 时期的记录：

- **仍然有效**：会话契约（不要发全量 messages）、模型/端点/联网规则、思考链链路、
  SQLite 分库、前端渲染契约。
- **已失效**：所有 `server/api/...` 路径、Hono RPC、zod、`@ai-sdk/langchain` 桥接。

## 九、下一步

1. 前端联调（真机跑一遍：首条消息、带图、切换会话、批量删除）
2. 流式途中「用户中断」的 UI（现在只在卸载/切会话时 abort）
3. `model-max-limit` 调用次数上限（如果需要）
4. 若 adapter 成熟，评估切回 AI SDK 协议
