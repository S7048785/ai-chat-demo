<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

# AGENTS.md — 项目协作指南

## 一、这是什么项目

一个前后端分离的 AI 聊天 demo：

- 前端 **Next.js（App Router）**，用 **AI SDK（`ai` + `@ai-sdk/react`）** 做流式对话，页面在 `app/chat/`。
- 后端 **Python + FastAPI**，独立进程跑在 `127.0.0.1:8000`，代码在 `backend/`；浏览器直连，跨域由 FastAPI 的 CORSMiddleware 放行。
- AI 层用 **LangChain Python**（`create_agent` + `ChatDeepSeek`）接 DeepSeek，走阿里百炼 OpenAI 兼容端点；会话记忆用 **LangGraph `AsyncSqliteSaver`**（`data/checkpoints.sqlite`），按 `thread_id` 隔离。
- 图片上传走**阿里云 OSS Python SDK v2**（`alibabacloud-oss-v2`）。
- 前端流式通信用**手写的 SSE + 极简 JSON 事件**（`reasoning-delta` / `text-delta` / `done` / `error`），后端 `app/ai/stream.py` 拼帧、前端 `features/chat/lib/stream-chat.ts` 解析，不引任何流式 SDK（见第四节）。

> **分支约定**：当前分支 `feat/fastapi-backend` 是对 master 上 Hono（TypeScript）后端的替代实验。
> 两个分支互不打扰、永不合并。master 的 `server/api/` 与本文档不再是同一套实现，别混着看。

## 二、技术栈速查

| 类别          | 选型                                              | 版本                                   |
| ------------- | ------------------------------------------------- | -------------------------------------- |
| 前端框架      | Next.js（App Router）                             | 16.4.6（有 breaking change，见第八节） |
| 前端包管理    | **Bun**                                           | 1.4.x                                  |
| 前端语言      | TypeScript（strict）                              | 6.0.3（**别升 7**：Hey API 生成器要编译器 API） |
| 后端框架      | FastAPI（Python 3.13）                            | ^0.118                                 |
| 后端包管理    | **uv**（`backend/pyproject.toml` + `uv.lock`）    | 0.13.x                                 |
| 后端校验      | Pydantic v2 + pydantic-settings                   | ^2.11                                  |
| 后端风格/测试 | ruff + pytest                                     | —                                      |
| 前端流式      | 手写 SSE + JSON 事件（无 SDK）                    | —                                      |
| 前端 API      | Hey API（`@hey-api/openapi-ts`，由后端 OpenAPI 生成） | 0.99.0                             |
| UI            | shadcn/ui（base-luma，Base UI 底层）+ Tailwind v4 | —                                      |
| Markdown      | `streamdown`（流式渲染）                          | ^2.8                                   |

## 三、架构与分层约定

### 目录职责

```
app/                        # Next.js 页面与路由（已无 api 路由，/api 不再由 Next 承担）
  chat/page.tsx             # 聊天入口（"use client"）
  chat/[threadId]/page.tsx  # 具体会话
backend/                    # Python 后端（独立进程）
  pyproject.toml            # 依赖 + ruff/pytest 配置
  app/
    main.py                 # 应用工厂：日志 → CORS → 异常处理 → 挂载路由
    exceptions.py           # AppError + 统一错误响应（detail / code）
    core/                   # config（pydantic-settings）、logging
    api/
      router.py             # 只做 include_router
      deps.py               # 依赖注入（业务开发后才有内容）
      routes/               # 一个模块 = 一个 APIRouter = 一组端点
      schemas/              # Pydantic 请求/响应模型（chat.py 是前后端契约）
    services/               # 业务层：不碰 Request/Response
    ai/                     # agent.py（组装）/ model.py（ChatDeepSeek）/ checkpointer.py / middleware/ / prompts.py
                            #   events.py（流式事件模型，前后端契约）/ stream.py（SSE 编码）
  tests/                    # pytest
components/ui/              # shadcn/ui 组件（`bunx shadcn add` 生成；drawer 来自 basecn）
features/chat/              # 聊天域，按职责分目录：
  components/               #   message-list / sidebar / 批量抽屉
    chat-input.tsx          #     **纯展示壳**：全受控，不读 store、不发请求
    chat-composer.tsx       #     容器：组装 draft/开关 store + 上传 hook + 提交守卫
  hooks/                    #   use-image-upload：上传编排（并发 3 / 失败重试 / abort / 最多 3 张）
  stores/                   #   zustand：sessions-store / pending-draft-store / model-options-store
  constants.ts              #   图片白名单、2MB、最多 3 张（容器与壳共用，避免壳依赖 hook）
  types.ts                  #   渲染模型（ChatMessage / ChatPart / ImageAttachment）+ API 类型 re-export
  lib/stream-chat.ts        #   手写流式协议客户端（SSE 解析 + 事件分发 + 错误归一）
  lib/sse.ts                #   SSE 帧读取（只拆帧，不解释内容）
  lib/chat-message.ts       #   渲染模型纯函数：新建消息 / 追加增量 / 历史回填
lib/api/                    # 后端 API 层（**没有手写请求**）
  generated/                #   Hey API 生成物，只读；`bun run gen:api` 重新生成
  client.ts                 #   生成客户端的基址 + 错误归一（ApiError）
  errors.ts                 #   ApiError + FastAPI detail 提取
  index.ts                  #   统一出口 `api.chat.*` / `api.oss.*`（薄适配，不含 fetch）
lib/                        # 全局工具：utils（再导出 cn）
docs/                       # 项目笔记与约定（索引见第五节）
```

### 分层硬规则

强制的约束（路由不写业务、service 不碰 Request、校验统一 Pydantic、配置只从 settings 读、错误统一抛 AppError）
已搬到 **`ROLE.md` 第一节**，动手前先读。

## 四、前后端契约（最容易出错的地方）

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
   `{text, images, thinking, search}`，响应是四种 SSE 帧（事件模型见 `app/ai/events.py`，帧编码见 `app/ai/stream.py`）。
   `done` 就是终止帧，没有 `[DONE]` 哨兵；没收到终态帧就断流按失败处理。
   **会话记忆在后端**：只发本轮这一条 user 消息，历史由 checkpointer 续。
4. **CORS 必须显式列 origin**：`CORS_ORIGINS`（逗号分隔，默认 `localhost:3000` / `127.0.0.1:3000`），
   不能用 `*`——开了 `allow_credentials` 时通配符会被浏览器拒绝。
5. **错误响应形状**：统一 `{"detail": "...", "code": "..."}`，`detail` 恒为可展示字符串（422 已被压平），
   前端 `ApiError` 直接读 `detail`。

## 五、改哪里先读哪篇

| 要改什么                                          | 先读                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| 后端目录结构、启动、契约同步                      | `backend/README.md`、`docs/fastapi-backend.md`                                |
| 前后端契约与迁移进度对照                          | `docs/fastapi-backend.md`                                                     |
| 生成 SDK（改接口后要做什么）                      | `openapi-ts.config.ts` + `backend/scripts/export_openapi.py`                  |
| 前端流式（SSE 协议）                             | `features/chat/lib/stream-chat.ts`、`backend/app/ai/stream.py`                |
| AI 域设计（agent 怎么搭）                         | `docs/ai-architecture.md`（**Hono/TS 时期记录，代码已删，结构思路参考**）     |
| 会话契约（UIMessage、thread_id、thinking/search） | `docs/ai-chat-contract.md`（**「不要发全量 messages」仍然有效**）             |
| 模型 / 端点 / 联网 / 思考                         | `ROLE.md` 第二节 + `docs/ai-model-rules.md`（**规则仍然有效**）               |
| agent middleware / 会话记忆 / 图片上传            | `docs/ai-middleware.md`、`docs/ai-memory.md`、`docs/ai-images.md`（历史实现） |
| 思考链渲染（前端折叠块）                          | `docs/ai-reasoning.md`（**前端部分仍然有效**）                                |

## 六、环境变量（.env，两边共用）

- `NEXT_PUBLIC_API_BASE_URL` — 前端请求的 Python 后端地址，默认 `http://127.0.0.1:8000`。
- `ENVIRONMENT` — `dev` 时开放 `/docs`、`/openapi.json`，日志 DEBUG。
- `CORS_ORIGINS` — 允许跨域的前端 origin，逗号分隔。
- `DASHSCOPE_API_KEY` — 阿里百炼 key（AI 对话，业务未开发）。
- `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_REGION` / `OSS_BUCKET` / `OSS_ENDPOINT` — 阿里云 OSS（业务未开发）。

对照见 `.env.example`；`.env` 本身不入库。

## 七、两个进程怎么起

```bash
# 终端 1：前端（仓库根）
bun run dev         # http://localhost:3000

# 终端 2：后端
bun run backend:sync  # 首次：装 Python 依赖（uv sync，等价于进 backend/ 跑 uv sync）
bun run dev:backend   # 开发：带 --reload，脚本内 cd backend + uv run uvicorn
bun run start:backend # 不带 reload 的启动（联调 / 排障用，避免改文件反复重启）
# 或者手动进 backend/ 跑：
uv run uvicorn app.main:app --reload --port 8000
```

uv 不在 PATH 时用完整路径（本机：`D:\XueXi\uv\uv.exe`）。
后端起来后先打 `http://127.0.0.1:8000/api/health`，前端 `/api` 请求失败时先确认这个。

## 九、常用命令

```bash
# 前端（Bun）
bun run dev / build / lint / typecheck / test
bunx shadcn add button                   # 新增 shadcn 组件
bunx shadcn apply luma                   # 切组件风格（preset 名不带 base- 前缀）

# 接口契约：改完后端路由/模型后必须重新生成前端 SDK
bun run gen:api                          # = api:spec（导出 openapi.json）+ api:gen（Hey API 生成）
bun run api:spec                         # 只导出 backend/openapi.json
bun run api:gen                          # 只生成 lib/api/generated（用已导出的 spec）

# 后端（backend/ 下，uv 不在 PATH 时换成完整路径）
uv sync
uv run uvicorn app.main:app --reload --port 8000
uv run ruff check .
uv run ruff format .
uv run pytest -q
```
