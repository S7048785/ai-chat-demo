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
- 前端用 **AI SDK 的 `useChat`**：流式协议是标准的 UI Message Stream，后端 `app/ai/stream.py` 自己拼帧输出（见第四节）。

> **分支约定**：当前分支 `feat/fastapi-backend` 是对 master 上 Hono（TypeScript）后端的替代实验。
> 两个分支互不打扰、永不合并。master 的 `server/api/` 与本文档不再是同一套实现，别混着看。

## 二、技术栈速查

| 类别 | 选型 | 版本 |
|---|---|---|
| 前端框架 | Next.js（App Router） | 16.4.6（有 breaking change，见第八节） |
| 前端包管理 | Node.js + pnpm | node 22 / pnpm 11 |
| 前端语言 | TypeScript（strict） | 7.0.2 |
| 后端框架 | FastAPI（Python 3.13） | ^0.118 |
| 后端包管理 | **uv**（`backend/pyproject.toml` + `uv.lock`） | 0.13.x |
| 后端校验 | Pydantic v2 + pydantic-settings | ^2.11 |
| 后端风格/测试 | ruff + pytest | — |
| 前端 AI | AI SDK `ai` + `@ai-sdk/react`（仅前端） | ai@7 |
| 前端校验 | zod | ^4 |
| UI | shadcn/ui（base-luma，Base UI 底层）+ Tailwind v4 | — |
| Markdown | `streamdown`（流式渲染） | ^2.8 |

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
  tests/                    # pytest
components/ui/              # shadcn/ui 组件（`pnpm exec shadcn add` 生成；drawer 来自 basecn）
features/chat/              # 聊天域，按职责分目录：
  components/               #   message-list / sidebar / 批量抽屉
    chat-input.tsx          #     **纯展示壳**：全受控，不读 store、不发请求
    chat-composer.tsx       #     容器：组装 draft/开关 store + 上传 hook + 提交守卫
  hooks/                    #   use-image-upload：上传编排（并发 3 / 失败重试 / abort / 最多 3 张）
  stores/                   #   zustand：sessions-store / pending-draft-store / model-options-store
  constants.ts              #   图片白名单、2MB、最多 3 张（容器与壳共用，避免壳依赖 hook）
  types.ts                  #   渲染模型（ChatMessage / PendingImage） + API 响应类型 re-export
lib/api/                    # 后端端点封装：client（基址/错误）/ sse（帧解析）/ chat / oss
  index.ts                  #   统一出口 `api.chat.*` / `api.oss.*`
lib/                        # 全局工具：utils（再导出 cn）
docs/                       # 项目笔记与约定（索引见第五节）
```

### 分层硬规则

强制的约束（路由不写业务、service 不碰 Request、校验统一 Pydantic、配置只从 settings 读、错误统一抛 AppError）
已搬到 **`ROLE.md` 第一节**，动手前先读。

## 四、前后端契约（最容易出错的地方）

1. **前端不经过 Next 转发**：`lib/api/client.ts` 里 `API_BASE_URL` 默认 `http://127.0.0.1:8000`，
   可用 `NEXT_PUBLIC_API_BASE_URL` 覆盖。**业务代码只调 `api.chat.*` / `api.oss.*`**，
   不出现 `fetch(...)`、`"/api/..."`、`JSON.stringify(...)`——端点路径只写在 `lib/api/` 里。
2. **TS 类型是手写的**：响应类型（`SessionItem` / `HistoryMessage`）定义在 `lib/api/chat.ts`，
   与 `backend/app/api/schemas/chat.py` 一一对应，**改一侧必须同步另一侧**；
   `features/chat/types.ts` 只 re-export 响应类型并保留渲染模型（`ChatMessage` / `ChatPart`）。
3. **流式端点不走 `apiFetch`**：它由 `DefaultChatTransport` 直接请求 `apiUrl(...)`，
   客户端解析交给 `useChat`。请求体是 `useChat` 的标准结构 `{messages: UIMessage[], thinking, search}`，
   后端只取最后一条 user 消息。响应必须带 `x-vercel-ai-ui-message-stream: v1`。
4. **CORS 必须显式列 origin**：`CORS_ORIGINS`（逗号分隔，默认 `localhost:3000` / `127.0.0.1:3000`），
   不能用 `*`——开了 `allow_credentials` 时通配符会被浏览器拒绝。
5. **错误响应形状**：统一 `{"detail": "...", "code": "..."}`，`detail` 恒为可展示字符串（422 已被压平），
   前端 `ApiError` 直接读 `detail`。

## 五、改哪里先读哪篇

| 要改什么 | 先读 |
|---|---|
| 后端目录结构、启动、契约同步 | `backend/README.md`、`docs/fastapi-backend.md` |
| 前后端契约与迁移进度对照 | `docs/fastapi-backend.md`（含 UI Message Stream 协议、adapter 实测结论） |
| AI 域设计（agent 怎么搭） | `docs/ai-architecture.md`（**Hono/TS 时期记录，代码已删，结构思路参考**） |
| 会话契约（UIMessage、thread_id、thinking/search） | `docs/ai-chat-contract.md`（**「不要发全量 messages」仍然有效**） |
| 模型 / 端点 / 联网 / 思考 | `ROLE.md` 第二节 + `docs/ai-model-rules.md`（**规则仍然有效**） |
| agent middleware / 会话记忆 / 图片上传 | `docs/ai-middleware.md`、`docs/ai-memory.md`、`docs/ai-images.md`（历史实现） |
| 思考链渲染（前端折叠块） | `docs/ai-reasoning.md`（**前端部分仍然有效**） |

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
pnpm dev            # http://localhost:3000

# 终端 2：后端（两种等价写法）
pnpm dev:backend    # 在仓库根执行，脚本内 cd backend + uv run uvicorn
# 或者手动进 backend/ 跑：
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

uv 不在 PATH 时用完整路径（本机：`D:\XueXi\uv\uv.exe`）。
后端起来后先打 `http://127.0.0.1:8000/api/health`，前端 `/api` 请求失败时先确认这个。

## 八、Next.js 16 的坑（本项目已踩过）

- **本分支已移除 `serverExternalPackages`**：后端迁到 Python 后，Next 进程里不再跑 LangChain，
  原先为绕开 Turbopack 动态 `import(config.package)` 报错而设的项已删除。**不要照 master 的记忆加回来**。
- 本版本 Next.js 有 breaking change，写代码前先读 `node_modules/next/dist/docs/` 里对应指南，别照搬老版本记忆。

## 九、常用命令

```bash
# 前端
pnpm dev / pnpm build / pnpm lint / pnpm typecheck / pnpm test
pnpm exec shadcn add button              # 新增 shadcn 组件
pnpm exec shadcn apply luma              # 切组件风格（preset 名不带 base- 前缀）

# 后端（backend/ 下，uv 不在 PATH 时换成完整路径）
uv sync
uv run uvicorn app.main:app --reload --port 8000
uv run ruff check .
uv run ruff format .
uv run pytest -q
```

## 十、代码风格约定

- **前端用 oxlint**（`.oxlintrc.json`），改完跑 `pnpm lint`；类型检查 `pnpm typecheck`。
- **前端测试用 Vitest**：测试文件 `*.test.ts(x)` 不进版本库（`.gitignore`），本地跑。
- **后端用 ruff**（配置在 `pyproject.toml`，line-length 100，select E/F/I/UP/B/SIM），改完跑 `uv run ruff check .`。
- **后端测试用 pytest**，用例在 `backend/tests/`，跑 `uv run pytest -q`。
- **后端类型注解写全**（`mypy app` 目前不强制卡门禁，但新代码要能过）。
- 路径别名 `@/*` 指向仓库根（`tsconfig.json` 的 `paths`）。
- 前端表单/接口校验统一 zod，后端统一 Pydantic，避免手写冗余判断。
