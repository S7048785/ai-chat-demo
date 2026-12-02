# ROLE.md — 硬规则

只放**强制性约束**：违反就会坏、会返工、或者会静默失效的规则。

- 背景、架构、契约解释 → `AGENTS.md`
- 踩坑过程与实测数据 → `docs/`

动手前先过一遍本文件。

---

## 一、分层硬规则

1. **`server/api/index.ts` 只做组装**：`basePath("/api")` 在这里统一加，子路由里不要重复写 `/api` 前缀。新路由通过 `.route("/xx", xxRoutes)` 挂载。
2. **路由层不写业务逻辑**：`routes/` 只负责接请求、`zValidator` 校验、调 service、返回。
3. **业务逻辑放 `services/`**：不 import Hono 的 Context，只依赖 schema 推导出的类型（如 `ChatRequest`）。
   **AI 域怎么切**：`services/ai.ts` 仍是对外业务 facade（chat / streamChat / 历史读写），业务方法不要搬走；
   agent 的组装与基础设施放 `server/api/ai/`（`agent.ts` 管模型 + middleware + checkpointer，另有 `middleware/`、`prompts/`）。
   细节与踩坑见 `docs/ai-architecture.md`，其余 AI 主题的文档索引在 `AGENTS.md` 第四节。
4. **Service 用 `abstract class` 作静态方法容器**：`abstract` 表示禁止实例化，方法全 `static`，单例用 `private static` 字段惰性创建。
5. **校验统一用 zod**：schema 放 `schemas/`，独立成文件方便复用；类型用 `z.infer<typeof schema>` 推导，不要手写接口。
6. **路由必须链式写**（Hono RPC 类型推导的前提）：`get/post/route` 的返回值携带合并后的 Schema，分步调用（`app.get(...)` 单独一行）会丢弃返回值，导致 `typeof app` 的 Schema 为空、前端 `hc<AppType>` 推导成 `unknown`。`index.ts` 里用 `const routes = new Hono().basePath("/api").get(...).route(...)` 链式，然后 `export const app = routes` + `export type AppType = typeof routes`。详见 `docs/hono-rpc.md`。

## 二、模型与联网搜索硬规则

> **改模型 / 端点 / 联网配置前，必须先读 `docs/ai-model-rules.md`。** 里面是踩坑后固化下来的强制约定（模型固定 deepseek、联网开关不能丢、判断联网看 `prompt_tokens`、改前先 A/B 实测）。别凭记忆或模型自述下结论，否则会重犯已踩过的坑。
