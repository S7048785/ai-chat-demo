# 硬规则

> 由 `AGENTS.md` 第三节、第四节索引。原 `ROLE.md`（2026-12-11 迁入本目录并删除）。
>
> 只放**强制性约束**：违反就会坏、会返工、或者会静默失效的规则。
>
> - 背景、架构、目录解释 → `AGENTS.md`、`backend/README.md`
> - 踩坑过程与实测数据 → `docs/`
>
> 动手前先过一遍本文件。

---

## 一、分层硬规则（Python 后端）

1. **`app/main.py` 只做组装**：日志 → 中间件（CORS）→ 异常处理 → `include_router(api_router, prefix=settings.api_prefix)`。
   `/api` 前缀在这里统一加，**路由模块内部不要再写 `/api` 前缀**。
2. **路由层不写业务逻辑**：`app/api/routes/` 只负责接请求、Pydantic 校验、调 service、返回。
   一个模块 = 一个 `APIRouter` = 一组相关端点，由 `app/api/router.py` 汇总挂载。
3. **业务逻辑放 `app/services/`**：不得 import `Request` / `Response` / `JSONResponse`，只依赖 `app/api/schemas/` 的模型。
   AI 域的基础设施（agent 组装、checkpointer、middleware、prompts、tools）放 `app/ai/`，
   对外业务 facade 仍留在 `services/`，别把业务方法搬进 `ai/`。
4. **校验统一用 Pydantic**：模型放 `app/api/schemas/`；禁止在路由里手写 `if not xxx: raise ...` 做字段校验。
   camelCase 入参用 `Field(alias=...)` + `model_config = ConfigDict(populate_by_name=True)` 承接，内部一律 snake_case。
5. **错误响应只有一种形状**：业务异常抛 `app.exceptions.AppError`（带 status_code / code），
   校验失败交给 `RequestValidationError` handler，未捕获异常交给全局 handler。
   **不要在路由里手搓 `JSONResponse` 返回错误**，否则前端拿到的 `detail` 形状会不一致。
6. **配置只从 `app.core.config.settings` 读**：业务代码里不出现 `os.environ` / `os.getenv`。
   新配置项加进 `Settings` 并同步更新 `.env.example`。
7. **类型注解写全**：公共函数、service 方法、路由 handler 的入参与返回值都要标注（细则见 `code-style.md`）。

## 二、前后端契约硬规则

> 「为什么是这样」的说明见 `contracts.md`；这里只列必须遵守的条目。

1. **契约类型不手写**：`SessionItem` / `HistoryMessage` 等由 `bun run gen:api` 从后端 OpenAPI 生成。
   改了 `backend/app/api/schemas/` 就必须重新生成，**不要手改 `lib/api/generated/`**；
   `features/chat/types.ts` 只 re-export 契约类型。
2. **请求一律走 `lib/api/`**：业务代码调 `api.chat.*` / `api.oss.*`，不出现 `fetch(...)`、
   `"/api/..."`、`JSON.stringify(...)`。端点路径、请求体、SSE 编码只写在 `lib/api/` 里。
   需要裸 URL 的极少数场景才用 `apiUrl()`（来自 `lib/api/client.ts`）。
3. **流式端点不能用生成的 SDK**：SSE 无法用 JSON 契约表达，前端由 `lib/stream-chat.ts` 手写 `fetch` 解析，
   不走 `lib/api/` 的生成客户端。后端帧编码只在 `app/ai/stream.py`，路由层只负责调编码器 + 补响应头。
4. **CORS 必须显式列 origin**（`CORS_ORIGINS`），不能用 `*`——开了 `allow_credentials` 时通配符会被浏览器拒绝。
5. **SSE 帧编码只写在 `app/ai/stream.py`**：service 只产出事件对象
   （`reasoning-delta` / `text-delta` / `done` / `error` / `ui-render`），不要在其他层拼 `data: ...` 字符串。
   换协议只改这一个函数 + 前端解析器。
6. **只发最后一条用户消息**：请求体是 `{text, images[], thinking, search}`，不要改成发全量历史——
   LangGraph 的 messages reducer 会把每条都当新消息追加，历史会重复累积。
7. **展示组件不读 store、不发请求**：`chat-input.tsx` 是纯受控壳（状态走 props、动作走回调）；
   组装 store、上传 hook、提交守卫的容器是 `chat-composer.tsx`。往输入区加新状态时，
   先判断它属于容器还是壳——**不要往壳里塞 store 读取或 API 调用**。

## 三、模型与联网搜索硬规则

> **改模型 / 端点 / 联网配置前，必须先读 `docs/ai-model-rules.md`。** 里面是踩坑后固化下来的强制约定
> （模型固定 deepseek、联网开关不能丢、判断联网看 `prompt_tokens`、改前先 A/B 实测）。
> 该文档写于 Hono/TS 时期，**代码路径已失效，但规则本身在 Python 侧同样适用**。
> 别凭记忆或模型自述下结论，否则会重犯已踩过的坑。

> 当前实现：`app/ai/model.py`（ChatDeepSeek）+ `app/ai/middleware/model_options.py`
> （按 context 覆盖 `extra_body` 里的 `enable_thinking` / `enable_search`，
> 走 `request.override(model_settings=...)`，不再用 `model_copy` 造新实例）。
> 基线两个开关都是 `true`，middleware 每轮覆盖；改基线前先按上一段做 A/B 实测。
