<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

# AGENTS.md — 项目协作指南

## 一、这是什么项目

一个 Next.js（App Router）+ Hono + LangChain 的 AI 聊天 demo。核心能力：

- 前端用 **AI SDK（`ai` + `@ai-sdk/react`）** 做流式对话，页面在 `app/chat/page.tsx`。
- 后端用 **Hono**（挂在 Next.js catch-all 路由上）提供 `/api/*` 接口。
- AI 层用 **LangChain agent**（`createAgent` + `initChatModel`）接 DeepSeek，走阿里百炼的 OpenAI 兼容端点。
- 短期记忆用 **`SqliteSaver`**（LangGraph checkpointer，落 `data/checkpoints.sqlite`），按 `thread_id` 隔离会话。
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
| UI | shadcn/ui（base-luma style，Base UI 底层）+ Tailwind v4 | — |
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
components/ui/              # shadcn/ui 组件（base-luma，用 `pnpm exec shadcn add` 生成；drawer 来自 basecn）
features/chat/              # 聊天域，按职责分目录：
  components/               #   UI：chat-workspace / chat-input / message-list / sidebar / 批量抽屉 / reasoning-line
  stores/                   #   zustand 状态：sessions-store（会话清单）/ pending-draft-store（未发送草稿）
  types.ts                  #   从 RPC 客户端推导的响应类型（SessionItem / HistoryMessage）
lib/                        # 全局工具：api-client（Hono RPC 单例 hc<AppType>）、utils（再导出 cn）
docs/                       # 项目踩坑笔记（见下）
scripts/                    # 一次性脚本（用 pnpm 跑）
```

### 分层硬规则

强制的分层约束（组装层只做组装、路由不写业务、service 不碰 Context、校验统一 zod、路由链式写以保住 RPC 类型）已搬到 **`ROLE.md` 第一节**，动手前先读。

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

- 用 **`SqliteSaver`**（`@langchain/langgraph-checkpoint-sqlite`），数据在 `data/checkpoints.sqlite`，**服务重启不丢**。`MemorySaver` 是进程内存版，换回去历史就随重启清零。
- `data/checkpoints.sqlite` 与 `data/sessions.sqlite`（会话清单）**必须分文件**：两个独立 better-sqlite3 连接并发写同一文件会 `SQLITE_BUSY`。
- `thread_id` 是会话隔离键：相同 = 续历史，不同 = 各自独立。
- **`CheckpointerService` 必须用模块级单例 + `globalThis` 缓存**：避免 Next.js HMR 热重载时重复建连接。不要每次请求 new 一个。

### 模型初始化

- 用 `initChatModel("deepseek-v4.1-flash-1017", { modelProvider: "deepseek", ... })`，从 `langchain` 主入口导入。
- **`modelProvider` 必须是 `"deepseek"`，不能写 `"openai"`。** 它决定 chunk 上的 `response_metadata.model_provider` 标签，进而决定 core 用哪个 content-block 翻译器；写 `openai` 会让思考链静默失效（表现为前端思考块空白，但 `output_token_details.reasoning` 有值）。详见 `docs/ai-reasoning.md`。
- **`baseURL` 必须放进 `configuration: { baseURL: "..." }`**，不能放顶层（顶层会被静默丢弃，请求发到 OpenAI 官方报 401）。
- 端点：`https://maas.qianwenaiapi.com/compatible-mode/v1`，key 用 `DASHSCOPE_API_KEY`。
- 非标准参数（如联网 `enable_search`）用 `modelKwargs` 透传。
- 详见 `docs/langchain-initChatModel.md`。

### 模型与联网搜索硬规则

改模型 / 端点 / 联网配置前，先看 **`ROLE.md` 第二节**（模型固定 deepseek、联网开关不能丢、判断联网看 `prompt_tokens`、改前先 A/B 实测），细节在 `docs/ai-model-rules.md`。

## 五、环境变量（.env）

- `DASHSCOPE_API_KEY` — 阿里百炼 key（AI 对话）。
- `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_REGION` / `OSS_BUCKET` / `OSS_ENDPOINT` — 阿里云 OSS 上传。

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
pnpm exec shadcn add button              # 新增 shadcn 组件（用本地已装的 shadcn 版本）
pnpm exec shadcn apply luma              # 切组件风格（preset 名不带 base- 前缀，写 base-luma 会报错）
pnpm exec shadcn add https://basecn.dev/r/drawer-base.json   # 装 basecn 的 drawer（覆盖 components/ui/drawer.tsx）
```

## 八、代码风格约定

- 用 **oxlint**（配置见 `.oxlintrc.json`，替代原 ESLint）。改完跑 `pnpm lint`。
- **测试用 Vitest**（配置见 `vitest.config.ts`）：jsdom 环境 + `@vitejs/plugin-react` + `@/*` 别名；测试文件命名 `*.test.ts(x)`，用 `@testing-library/react` 渲染组件。目前只测前端组件。
- **不再使用 Prettier / 格式化脚本**，代码风格靠编辑器/手动保持一致。
- 路径别名 `@/*` 指向项目根（见 `tsconfig.json` 的 `paths`）。
- 中文注释、中文回复；注释解释「为什么」而非「做了什么」。
- 表单/接口校验统一 zod，避免手写冗余判断。