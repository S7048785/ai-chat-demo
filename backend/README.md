# ai-chat-backend

AI 聊天 demo 的 Python 后端，FastAPI + uv。前端是仓库根目录的 Next.js（App Router），
两者独立进程运行，浏览器直连本服务（默认 `http://127.0.0.1:8000`）。

**当前状态：只有工程骨架，业务代码未开发。** 已提供 `/api/health` 与 `/api/echo` 两个自检端点。

## 快速开始

```bash
# 都在 backend/ 目录下执行
uv sync                                      # 建 .venv 并装依赖
uv run uvicorn app.main:app --reload --port 8000
```

> `uv` 不在 PATH 时用完整路径，例如 `D:\XueXi\uv\uv.exe sync`。

跑通后：

- 健康检查 <http://127.0.0.1:8000/api/health>
- 交互文档 <http://127.0.0.1:8000/docs>（仅 dev 环境开放）

## 目录结构

```
backend/
  pyproject.toml          # 依赖、ruff、pytest 配置
  uv.lock                 # 提交进版本库，保证各机器依赖一致
  app/
    main.py               # 应用工厂：日志 → CORS → 异常处理 → 挂载路由
    exceptions.py         # AppError + 统一错误响应（detail/code）
    core/
      config.py           # pydantic-settings，读仓库根 .env / backend/.env
      logging.py          # 统一日志格式
    api/
      router.py           # 只做 include_router
      deps.py             # 依赖注入（业务开发后才有内容）
      routes/             # 一个模块 = 一个 APIRouter = 一组端点
      schemas/            # Pydantic 请求/响应模型
    services/             # 业务层（不碰 Request/Response）
    ai/                   # AI 域预留：agent / checkpointer / middleware / prompts
  tests/                  # pytest
```

## 分层规则

硬规则写在仓库根 `ROLE.md` 第一节，这里只列结论：

1. `routes/` 只做「接请求 → Pydantic 校验 → 调 service → 返回」。
2. 业务逻辑放 `services/`，不要 import `Request` / `Response` / `JSONResponse`。
3. 校验统一用 Pydantic（`schemas/`），不要手写 if 判断参数。
4. 异常统一抛 `AppError`，响应形状由 `exceptions.py` 保证一致。
5. 配置统一读 `app.core.config.settings`，业务代码里不出现 `os.environ`。

## 前后端契约

前端 `features/chat/types.ts` 是手写类型，与 `app/api/schemas/chat.py` 一一对应。
**改任一侧必须同步另一侧**（TS 看不到 Python 类型）。接口多起来后可以改成
从 FastAPI 导出的 OpenAPI 生成 TS 类型。

## 常用命令

```bash
uv run ruff check .            # 静态检查
uv run ruff format .           # 格式化
uv run pytest -q               # 跑测试
uv run mypy app                # 类型检查（骨架阶段未强制）
```

## 依赖策略

骨架阶段只装 Web 必需依赖（fastapi / uvicorn / pydantic / pydantic-settings / python-multipart）。
`langchain`、`langgraph`、`langgraph-checkpoint-sqlite`、`dashscope` 等 AI 依赖
等真正开发对话接口时再加，避免现在拉一堆用不上的包。
