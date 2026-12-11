# AI Chat Demo

前后端分离的 AI 聊天 demo：Next.js 前端 + Python/FastAPI 后端。

> **分支说明**：当前分支 `feat/fastapi-backend` 用 Python 后端替代 master 上的 Hono（TypeScript）实现。
> 两个分支互不打扰、**永不合并**。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Next.js 16（App Router）、AI SDK（`ai` + `@ai-sdk/react`）、Tailwind v4、shadcn/ui |
| 后端 | Python 3.13、FastAPI、Pydantic v2、uv |
| 状态 | zustand（前端） |
| 校验 | zod（前端）、Pydantic（后端） |

## 快速开始

```bash
cp .env.example .env          # 按需填 DASHSCOPE_API_KEY / OSS 等

pnpm install                  # 前端依赖
pnpm dev                      # 前端 → http://localhost:3000

# 另开一个终端
cd backend
uv sync                       # 后端依赖（uv 不在 PATH 时用完整路径）
uv run uvicorn app.main:app --reload --port 8000
```

后端起来后先访问 <http://127.0.0.1:8000/api/health> 确认；dev 环境还有交互文档 <http://127.0.0.1:8000/docs>。

## 目录

```
app/                # Next.js 页面（已无 api 路由，API 全部由 Python 后端承担）
features/chat/      # 聊天域：components / stores / types.ts
lib/api/            # 前端 API 层：client / sse / chat / oss，业务代码只调 api.chat.*
backend/            # Python 后端（FastAPI，独立进程）
docs/               # 设计文档与踩坑记录
```

## 当前状态

- 前端：聊天 UI、会话列表、批量删除、图片上传、思考链渲染（沿用 Hono 时期实现，已改为直连后端）。
- 后端：**只有工程骨架**（配置、日志、CORS、异常处理、健康检查、回显）。
  会话列表、历史消息、流式对话、OSS 上传、模型接入均待开发。

迁移清单与契约见 [`docs/fastapi-backend.md`](docs/fastapi-backend.md)；
协作硬规则见 [`docs/agents/hard-rules.md`](docs/agents/hard-rules.md)，架构说明见 [`AGENTS.md`](AGENTS.md)。
