# ai-chat-backend

AI 聊天 demo 的 Python 后端，FastAPI + LangChain。前端是仓库根目录的 Next.js（App Router），
两者独立进程运行，浏览器直连本服务（默认 `http://127.0.0.1:8000`）。

已实现：会话清单（SQLite）、LangGraph 会话记忆、DeepSeek 流式对话（SSE）、OSS 图片上传。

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
    main.py               # 应用工厂 + lifespan（SQLite 初始化/关闭）
    exceptions.py         # AppError + 统一错误响应（detail/code）
    core/
      config.py           # pydantic-settings，读仓库根 .env / backend/.env
      db.py               # sessions 库的短连接与建表
      logging.py          # 统一日志格式
    api/
      router.py           # 只做 include_router
      deps.py             # 依赖注入（暂空）
      routes/
        meta.py           # /health、/echo
        chat.py           # 会话 CRUD + SSE 流式对话（SSE 编码只在这里）
        oss.py            # multipart 上传
      schemas/            # Pydantic 请求/响应模型（chat.py 是前后端契约）
    services/
      session_store.py    # 会话清单 CRUD（sqlite3）
      chat.py             # agent 调用、流式事件、历史读写
      oss.py              # OSS v2 上传 + 公网 url
    ai/
      model.py            # ChatDeepSeek（固定 deepseek + 百炼端点）
      agent.py            # create_agent：model + middleware + checkpointer
      checkpointer.py     # AsyncSqliteSaver 单例
      middleware/         # model_options（思考/联网开关）
      prompts.py          # system prompt（未接入）
  tests/                  # pytest
```

## 分层规则

硬规则写在 `docs/agents/hard-rules.md` 第一节，这里只列结论：

1. `routes/` 只做「接请求 → Pydantic 校验 → 调 service → 返回」。
2. 业务逻辑放 `services/`，不要 import `Request` / `Response` / `JSONResponse`。
3. 校验统一用 Pydantic（`schemas/`），不要手写 if 判断参数。
4. 异常统一抛 `AppError`，响应形状由 `exceptions.py` 保证一致。
5. 配置统一读 `app.core.config.settings`，业务代码里不出现 `os.environ`。
6. **SSE 帧的编码只在 `app/ai/stream.py`**：service 产出事件字典，编码器负责
   `data: {json}\n\n` 与 AI SDK 的帧编排。`ai/stream.py` 不 import services（否则双向依赖），
   由路由层把 `ChatService.stream_chat(...)` 的事件流接进来。
   这样换协议（比如将来切回 AI SDK）只改一处。

## 数据

| 文件 | 内容 | 访问方式 |
|---|---|---|
| `data/sessions.sqlite` | 会话清单 | `sqlite3` 短连接 |
| `data/checkpoints.sqlite` | LangGraph 对话快照 | `aiosqlite` + `AsyncSqliteSaver` |

两个文件都被 `.gitignore` 的 `/data/` 忽略。分开的原因：避免两个独立连接并发写同一文件触发
`SQLITE_BUSY`。Python 的 saver 与 TS 版 checkpoint 格式互通，旧会话能直接读。

## OSS 配置

`OSS_REGION` 必须是**区域 ID**（`cn-beijing`）。从阿里云控制台复制的 `oss-cn-beijing`
是 endpoint 的前缀，不是 region：TS 的 `ali-oss` 能识别，Python v2 SDK 会返回

```
400 InvalidArgument: Invalid signing region in Authorization header
```

`app/core/config.py` 的 `oss_region_id` / `oss_endpoint_url` 会把 `oss-cn-beijing`、
`cn-beijing`、带不带 `https://` 的 endpoint 都归一化，所以 `.env` 不用改。
另：v2 SDK 的 `put_object` 只返回 status/etag，**不返回 url**，公网地址由 `OssService.public_url` 按
`https://{bucket}.{endpoint}/{key}` 拼（默认 bucket 公共读）。

## 流式协议

见仓库根 `docs/fastapi-backend.md` 第四节。要点：

- 请求体是 `useChat` 的标准结构 `{messages: UIMessage[], thinking, search}`
- 响应必须带 `x-vercel-ai-ui-message-stream: v1`，帧为 `start` / `reasoning-*` / `text-*` / `finish` / `[DONE]`
- 流开始后 HTTP 已是 200，错误只能以 `error` 帧下发

## 前后端契约

前端 `features/chat/types.ts` 是手写类型，与 `app/api/schemas/chat.py` 一一对应。
**改任一侧必须同步另一侧**（TS 看不到 Python 类型）。

## 常用命令

```bash
uv run ruff check .            # 静态检查
uv run ruff format .           # 格式化
uv run pytest -q               # 跑测试（不调真模型）
uv run mypy app                # 类型检查（未强制卡门禁）
```

## 依赖

| 包 | 用途 |
|---|---|
| fastapi / uvicorn / pydantic / pydantic-settings | Web 骨架 |
| python-multipart | 图片上传 |
| langchain / langchain-deepseek | agent + ChatDeepSeek |
| langgraph / langgraph-checkpoint-sqlite / aiosqlite | 会话记忆 |
| alibabacloud-oss-v2 | OSS 上传（不是老的 oss2） |
