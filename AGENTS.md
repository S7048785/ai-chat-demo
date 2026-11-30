<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

# AGENTS.md — 项目协作指南

给在本仓库工作的 AI 编码助手看的说明。读完再动手。

## 一、这是什么项目

一个 Next.js（App Router）+ Hono + LangChain 的 AI 聊天 demo。核心能力：

- 前端用 **AI SDK（`ai` + `@ai-sdk/react`）** 做流式对话，页面在 `app/chat/page.tsx`。
- 后端用 **Hono**（挂在 Next.js catch-all 路由上）提供 `/api/*` 接口。
- AI 层用 **LangChain agent**（`createAgent` + `initChatModel`）接 DeepSeek，走阿里百炼的 OpenAI 兼容端点。
- 短期记忆用 **MemorySaver**（进程内内存 checkpointer），按 `thread_id` 隔离会话。
- 图片上传走**阿里云 OSS**。

## 二、技术栈速查

| 类别 | 选型 | 版本 |
|---|---|---|
| 框架 | Next.js（App Router） | 16.4.6（有 breaking change，见下） |
| 运行时/包管理 | Node.js + pnpm（pnpm-lock.yaml，脚本用 `pnpm`） | node 22 / pnpm |
| TypeScript | tsc（`tsconfig.json`，strict 模式） | 7.0.2 |
| 后端 | Hono + `@hono/vercel` + `@hono/zod-validator` | ^4 / ^1 |
| AI | `ai`（Vercel AI SDK）+ LangChain | ai@7 / langchain@1.6 |
| 校验 | zod（前端 + 后端 schema 统一） | ^4 |
| UI | shadcn/ui（base-nova style，Base UI 底层）+ Tailwind v4 | — |
| 样式工具 | `cn`（`cn` 包，非 clsx+tailwind-merge 手写） | ^0.5 |
| Markdown | `streamdown`（流式渲染，drop-in 替代 react-markdown） | ^2.8 |

## 三、架构与分层约定

### 目录职责

```
app/                        # Next.js 页面与路由
  api/[[...route]]/route.ts # catch-all：兜住所有 /api/*，转交 Hono
  chat/page.tsx             # AI 聊天 demo（"use client"）
server/api/                 # 后端（Hono 应用，只在服务端运行）
  index.ts                  # 组装层：链式 basePath("/api") + route() 挂载，导出 app + AppType
  routes/                   # 路由层：接请求 → 校验 → 调 service → 返回
  schemas/                  # zod schema + 推导出的类型
  services/                 # 业务层：纯业务，不碰 Hono Context
  prompts/                  # system prompt 等提示词
components/ui/              # shadcn/ui 组件（用 `shadcn@latest add` 生成）
features/chat/              # 聊天页模块化拆分后的组件（sidebar/message-list/chat-input/client 等）
docs/                       # 项目踩坑笔记（见下）
scripts/                    # 一次性脚本（用 pnpm 跑）
```

### 分层硬规则（改动时务必遵守）

1. **`server/api/index.ts` 只做组装**：`basePath("/api")` 在这里统一加，子路由里不要重复写 `/api` 前缀。新路由通过 `.route("/xx", xxRoutes)` 挂载。
2. **路由层不写业务逻辑**：`routes/` 只负责接请求、`zValidator` 校验、调 service、返回。
3. **业务逻辑放 `services/`**：不 import Hono 的 Context，只依赖 schema 推导出的类型（如 `ChatRequest`）。
4. **Service 用 `abstract class` 作静态方法容器**：`abstract` 表示禁止实例化，方法全 `static`，单例用 `private static` 字段惰性创建。
5. **校验统一用 zod**：schema 放 `schemas/`，独立成文件方便复用；类型用 `z.infer<typeof schema>` 推导，不要手写接口。
6. **路由必须链式写**（Hono RPC 类型推导的前提）：`get/post/route` 的返回值携带合并后的 Schema，分步调用（`app.get(...)` 单独一行）会丢弃返回值，导致 `typeof app` 的 Schema 为空、前端 `hc<AppType>` 推导成 `unknown`。`index.ts` 里用 `const routes = new Hono().basePath("/api").get(...).route(...)` 链式，然后 `export const app = routes` + `export type AppType = typeof routes`。详见 `docs/hono-rpc.md`。

### 请求校验示例（新增接口照这个来）

```ts
// schemas/xxx.ts
export const xxxSchema = z.object({ /* ... */ })
export type XxxRequest = z.infer<typeof xxxSchema>

// routes/xxx.ts
import { zValidator } from "@hono/zod-validator"
xxxRoutes.post("/xxx", zValidator("json", xxxSchema), async (c) => {
  const body = c.req.valid("json")   // 已校验 + 有类型推导
  const result = await XxxService.doThing(body)
  return c.json(result)
})
```

## 四、AI 对话的关键设计（改前必读）

### 会话契约：流式发 UIMessage，非流式发 text

- `POST /api/ai/chat-stream/:threadId`：请求体 `{ messages: UIMessage[] }`，**前端只放最后一条 user 消息**。后端用 `toBaseMessages`（`@ai-sdk/langchain`）转成 LangChain 消息，再取最后一条 human 交给 agent。
- `POST /api/ai/chat/:threadId`（非流式）：仍接收 `{ text, img_url? }`，未改造。
- 两个端点的 thread_id 都走 URL 路径参数；历史由 checkpointer 按 `thread_id` 维护，前端不传历史。

**绝对不要改成发全量 messages。** `toBaseMessages` 不保留 `UIMessage.id`（`convertUserContent` / `convertAssistantContent` 只取 content 和 tool_calls），而 LangGraph 的 `messages` reducer 靠 id 去重、无 id 就当场生成新 UUID 并追加。发全量 = checkpoint 里每轮再叠一份历史，模型下一轮会读到重复问答对、开始自我复读。将来若真要让前端做历史真源，必须先用 `new RemoveMessage({ id: REMOVE_ALL_MESSAGES })` 清空 checkpoint 再写。

### 图片上传（多模态）

链路：输入框选图 → 本地 object URL **立即回显** → 同时 `POST /api/oss/upload`（multipart，2MB 上限、扩展名白名单）→ 拿到公网 url → 发送时以 `FileUIPart { type:"file", mediaType, url }` 交给 `sendMessage`。

- **不要传 `FileList` / base64**：AI SDK 会把 `File` 转成 data URL 塞进 parts，请求体直接膨胀到 MB 级。必须传已上传的 OSS url。
- 后端不用为图片加逻辑：`toBaseMessages` 对 `mediaType` 以 `image/` 开头的 file part 会转成 `{ type: "image", url }`，`@langchain/openai` 再转成 `image_url`（模型原生多模态，见 `docs/langchain-initChatModel.md` 的实测表）。
- 历史回显靠 `getHistory` 额外返回的 `images: string[]`（从 checkpoint 的 image block 取 url）；纯图片消息没有文本，会话标题兜底为 `[图片]`。
- 上传未完成时禁止发送（`canSend` 里有 `!uploading`），否则会丢掉还没拿到 url 的图。

### 短期记忆（checkpointer）

- `MemorySaver` 存进程内存，**服务重启即清零**。要持久化需换 `SqliteSaver`。
- `thread_id` 是会话隔离键：相同 = 续历史，不同 = 各自独立。
- **`CheckpointerService` 必须用模块级单例 + `globalThis` 缓存**（避免 Next.js HMR 热重载导致记忆丢失）。不要每次请求 new 一个。

### 模型初始化

- 用 `initChatModel("deepseek-v4.1-flash-1017", { modelProvider: "deepseek", ... })`，从 `langchain` 主入口导入。
- **`modelProvider` 必须是 `"deepseek"`，不能写 `"openai"`。** 它决定 chunk 上的 `response_metadata.model_provider` 标签，进而决定 core 用哪个 content-block 翻译器；写 `openai` 会让思考链静默失效（表现为前端思考块空白，但 `output_token_details.reasoning` 有值）。详见 `docs/ai-reasoning.md`。
- **`baseURL` 必须放进 `configuration: { baseURL: "..." }`**，不能放顶层（顶层会被静默丢弃，请求发到 OpenAI 官方报 401）。
- 端点：`https://maas.qianwenaiapi.com/compatible-mode/v1`，key 用 `DASHSCOPE_API_KEY`。
- 非标准参数（如联网 `enable_search`）用 `modelKwargs` 透传。
- 详见 `docs/langchain-initChatModel.md`。

### 模型与联网搜索硬规则

> **改模型 / 端点 / 联网配置前，必须先读 `docs/ai-model-rules.md`。** 里面是踩坑后固化下来的强制约定（模型固定 deepseek、联网开关不能丢、判断联网看 `prompt_tokens`、改前先 A/B 实测）。别凭记忆或模型自述下结论，否则会重犯已踩过的坑。

## 五、环境变量（.env）

- `DASHSCOPE_API_KEY` — 阿里百炼 key（AI 对话）。
- `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_REGION` / `OSS_BUCKET` / `OSS_ENDPOINT` — 阿里云 OSS 上传。

> ⚠️ 注意：`.env` 里含真实密钥，**已在 .gitignore 中**（`.env*`），不要提交、不要贴进代码或文档、不要打印到日志/返回值。`server/api/index.ts` 里 `app.get("/")` 目前直接返回了 `process.env.DASHSCOPE_API_KEY`（`{ message: ... }`），这是明显的密钥泄露，待清理——改动需用户确认。

## 六、Next.js 16 的坑（本项目已踩过）

- **`next.config.ts` 里设了 `serverExternalPackages: ["langchain", "@langchain/openai", "@langchain/deepseek", "@langchain/core"]`**。这是为了绕开 Turbopack 打包 `initChatModel` 内部动态 `import(config.package)` 报的 `Cannot find module as expression is too dynamic`。**不要删这些项**，否则 `pnpm run dev` / `build` 会挂；新增 provider 包时也要同步加进来。
- 本版本 Next.js 有 breaking change，写代码前先读 `node_modules/next/dist/docs/` 里对应指南，别照搬老版本记忆。

## 七、常用命令

```bash
pnpm dev           # 启动开发服务器
pnpm build         # 生产构建
pnpm lint          # oxlint（配置见 .oxlintrc.json）
pnpm typecheck     # 类型检查（tsc --noEmit）
pnpm test          # 跑一遍测试（vitest run）
pnpm test:watch    # 测试 watch 模式

pnpm dlx tsx scripts/test-langchain.ts   # 跑 LangChain 连通性测试脚本
pnpm dlx shadcn@latest add button        # 新增 shadcn 组件
```

## 八、代码风格约定

- 用 **oxlint**（配置见 `.oxlintrc.json`，替代原 ESLint）。改完跑 `pnpm lint`。
- **测试用 Vitest**（配置见 `vitest.config.ts`）：jsdom 环境 + `@vitejs/plugin-react` + `@/*` 别名；测试文件命名 `*.test.ts(x)`，用 `@testing-library/react` 渲染组件。目前只测前端组件。
- **不再使用 Prettier / 格式化脚本**，代码风格靠编辑器/手动保持一致。
- 路径别名 `@/*` 指向项目根（见 `tsconfig.json` 的 `paths`）。
- 中文注释、中文回复；注释解释「为什么」而非「做了什么」。
- 表单/接口校验统一 zod，避免手写冗余判断。

## 九、踩坑笔记（docs/）

项目里 `docs/` 是踩坑归档，遇到同类问题先查，有新的坑也要补充进去：

- `docs/langchain-initChatModel.md` — `initChatModel` 用法、`baseURL`/`modelKwargs` 传参坑、千问联网与多模态实测。
- `docs/hono-rpc.md` — Hono RPC（`hc`）完整使用笔记：概念、链式路由导出 AppType、客户端调用、类型推导、流式接口不走 RPC 的边界。
- `docs/why-ai-sdk-not-langchain-react.md` — 对话流选型备注：为什么用 AI SDK 而不是 `@langchain/react`（含试做过、又回滚的实测成本与结论）。**有人想换之前先读这篇。**
- `docs/ai-reasoning.md` — 思考链渲染链路：为什么 `modelProvider` 必须是 `deepseek`（provider 标签决定 content-block 翻译器）、`ChatDeepSeek` 的注意点、前端 part 契约，以及历史会话如何从 checkpoint 回填思考内容。
