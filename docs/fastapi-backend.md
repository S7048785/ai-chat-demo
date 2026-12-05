# FastAPI 后端（本分支）

本分支 `feat/fastapi-backend` 把后端从 Hono（TypeScript，跑在 Next.js catch-all 路由里）
换成 Python + FastAPI（独立进程）。**与 master 的 Hono 实现互不打扰、永不合并。**

当前只搭了工程骨架，业务代码未开发。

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
- 没有 Next rewrites，也没有 `/api` 路由文件；删掉 `app/api/[[...route]]` 后 Next 不参与任何 API。
- 两个进程都要起，只起一个会表现为「页面能开、请求全挂」。

## 二、目录与职责

| 位置 | 职责 | 不该做什么 |
|---|---|---|
| `app/main.py` | 应用工厂：日志 → CORS → 异常 → 挂路由 | 不写端点、不写业务 |
| `app/core/config.py` | 唯一配置来源（pydantic-settings） | 别处不许 `os.environ` |
| `app/core/logging.py` | 统一日志格式，接管 uvicorn logger | 不在这里加业务日志 |
| `app/exceptions.py` | `AppError` + 三个 handler，统一错误形状 | 路由里不许手搓 JSONResponse |
| `app/api/router.py` | `include_router` 汇总 | 不写端点 |
| `app/api/routes/*` | 接请求 → 校验 → 调 service → 返回 | 不写业务逻辑 |
| `app/api/schemas/*` | Pydantic 请求/响应模型 | 不放业务方法 |
| `app/services/*` | 业务逻辑 | 不 import Request/Response |
| `app/ai/*` | AI 域预留（agent / checkpointer / middleware / prompts） | 业务 facade 不放这里 |
| `tests/*` | pytest | — |

## 三、契约（已定，实现待补）

沿用旧实现的路由形状，前端调用点不用改。**除 `/health`、`/echo` 外都还没有实现。**

| 端点 | 方法 | 状态 | 说明 |
|---|---|---|---|
| `/api/health` | GET | ✅ 已实现 | 探活，返回 status/service/version/environment |
| `/api/echo` | POST | ✅ 已实现 | 回显，验证 POST JSON 通路 |
| `/api/ai/sessions` | GET | ⬜ 待实现 | 会话列表 `{ sessions: [{thread_id,title,updated_at}] }` |
| `/api/ai/sessions/{threadId}/messages` | GET | ⬜ 待实现 | 历史 `{ messages: [{role,content,images,reasoning}] }` |
| `/api/ai/sessions/{threadId}` | DELETE | ⬜ 待实现 | 单删 `{ ok: true }` |
| `/api/ai/sessions/batch-delete` | POST | ⬜ 待实现 | 批删，请求体 `{ threadIds: [...] }` |
| `/api/ai/chat-stream/{threadId}` | POST | ⬜ 待实现 | SSE 流式对话（AI SDK UI Message Stream 协议） |
| `/api/oss/upload` | POST | ⬜ 待实现 | multipart 上传，返回 `{ url, key }` |

模型定义见 `app/api/schemas/chat.py`，前端对应 `features/chat/types.ts`。

### SSE 这一条要特别注意

旧实现用 `@ai-sdk/langchain` 的 `toUIMessageStream` 把 LangChain 流转成 AI SDK 的 UI Message Stream。
Python 侧没有等价库，需要用 [`ai` 的 Python SDK](https://pypi.org/project/ai/)（`vercel-ai-sdk`）
或手写 SSE 帧（`data: {"type":"text-delta",...}` + `data: [DONE]`）对齐协议。
**这是迁移里风险最高的一块**，动手前先确认前端 `useChat` 期望的事件类型。

## 四、与旧实现的对照（迁移清单）

| 旧文件（master，已删） | 新位置（计划） | 状态 |
|---|---|---|
| `server/api/index.ts` | `app/main.py` + `app/api/router.py` | ✅ 骨架完成 |
| `server/api/routes/ai.ts` | `app/api/routes/chat.py` | ⬜ |
| `server/api/routes/oss.ts` | `app/api/routes/oss.py` | ⬜ |
| `server/api/schemas/ai.ts`（zod） | `app/api/schemas/chat.py`（Pydantic） | ✅ 模型已写，路由未接 |
| `server/api/services/ai.ts` | `app/services/chat.py` | ⬜ |
| `server/api/services/oss.ts` | `app/services/oss.py` | ⬜ |
| `server/api/services/session-store.ts`（better-sqlite3） | `app/services/session_store.py`（sqlite3 / SQLAlchemy） | ⬜ |
| `server/api/ai/agent.ts` | `app/ai/agent.py` | ⬜ |
| `server/api/ai/checkpointer.ts` | `app/ai/checkpointer.py` | ⬜ |
| `server/api/ai/middleware/*` | `app/ai/middleware/*` | ⬜ |
| `server/api/ai/prompts/system.ts` | `app/ai/prompts/system.py` | ⬜ |

数据文件仍放仓库根 `data/`（已被 `.gitignore` 忽略）：`sessions.sqlite`、`checkpoints.sqlite`，
沿用旧的分库策略（两个文件分开，避免并发写同一文件触发 `SQLITE_BUSY`）。

## 五、旧文档怎么读

`docs/` 下的 `ai-*.md`、`deepseek-*.md`、`langchain-initChatModel.md` 等都是 Hono/TS 时期的记录：

- **仍然有效**：会话契约（不要发全量 messages）、模型/端点/联网规则、思考链渲染、SQLite 分库等结论。
- **已失效**：所有 `server/api/...` 文件路径、Hono RPC 类型链、zod 用法、`@ai-sdk/langchain` 桥接细节。

## 六、下一步（按依赖顺序）

1. 会话清单 + 历史读取（sqlite3，不涉及模型）
2. OSS 上传（`oss2` SDK，multipart 校验）
3. 模型接入（`langchain-openai` 指向百炼兼容端点，先做非流式 `/api/ai/chat/{threadId}`）
4. LangGraph checkpointer（`langgraph-checkpoint-sqlite`）接会话记忆
5. SSE 流式端点（对齐 AI SDK 协议）—— 与前端联调
6. middleware：思考/联网开关、调用次数上限
