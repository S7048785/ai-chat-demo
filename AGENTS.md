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
- AI 层用 **LangChain agent**（`createAgent` + `initChatModel`）接 DeepSeek，走阿里百炼的 OpenAI 兼容端点；agent 的组装在 `server/api/ai/agent.ts`。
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
  services/                 # 业务层：纯业务，不碰 Hono Context（ai 对话 facade / oss 上传 / session-store 会话清单）
  ai/                       # AI agent 域：agent 怎么搭、记忆怎么存
    agent.ts                #   agent 组装：模型端点 + middleware 链 + checkpointer，惰性单例
    checkpointer.ts         #   SqliteSaver 单例（会话记忆落 data/checkpoints.sqlite）
    middleware/             #   agent middleware：思考/联网开关、调用次数上限
    prompts/                #   system prompt 等提示词
components/ui/              # shadcn/ui 组件（base-luma，用 `pnpm exec shadcn add` 生成；drawer 来自 basecn）
features/chat/              # 聊天域，按职责分目录：
  components/               #   UI：chat-workspace / chat-input / message-list / sidebar / 批量抽屉 / reasoning-line
  stores/                   #   zustand 状态：sessions-store（会话清单）/ pending-draft-store（未发送草稿）
  types.ts                  #   从 RPC 客户端推导的响应类型（SessionItem / HistoryMessage）
lib/                        # 全局工具：api-client（Hono RPC 单例 hc<AppType>）、utils（再导出 cn）
docs/                       # 项目笔记与约定（索引见第四节，改 AI 相关代码前先读对应文档）
scripts/                    # 一次性脚本（pnpm dlx tsx 或 node --env-file=.env 跑）
```

### 分层硬规则

强制的分层约束（组装层只做组装、路由不写业务、service 不碰 Context、校验统一 zod、路由链式写以保住 RPC 类型）已搬到 **`ROLE.md` 第一节**，动手前先读。

## 四、AI 对话：改之前先读哪一篇

这一节只放索引。具体设计、契约与踩坑都在 `docs/` 下，按要改的地方挑一篇读，别凭记忆改。

| 要改什么 | 先读 |
|---|---|
| AI 域代码放哪、`AgentFactory` 怎么组装 | `docs/ai-architecture.md` |
| 会话契约（UIMessage、thread_id、thinking/search） | `docs/ai-chat-contract.md`（**含「不要发全量 messages」这条硬约束**） |
| agent middleware（思考/联网开关、调用次数上限） | `docs/ai-middleware.md` |
| 会话记忆（checkpointer） | `docs/ai-memory.md` |
| 图片上传（多模态） | `docs/ai-images.md` |
| 模型 / 端点 / 联网 / 思考 | `ROLE.md` 第二节 + `docs/ai-model-rules.md` |
| 思考链渲染（前端折叠块） | `docs/ai-reasoning.md` |

## 五、环境变量（.env）

- `DASHSCOPE_API_KEY` — 阿里百炼 key（AI 对话）。
- `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_REGION` / `OSS_BUCKET` / `OSS_ENDPOINT` — 阿里云 OSS 上传。

## 六、Next.js 16 的坑（本项目已踩过）

- **`next.config.ts` 里设了 `serverExternalPackages: ["langchain", "@langchain/deepseek", "@langchain/core"]`**。这是为了绕开 Turbopack 打包 `initChatModel` 内部动态 `import(config.package)` 报的 `Cannot find module as expression is too dynamic`。**不要删这些项**，否则 `pnpm run dev` / `build` 会挂；新增 provider 包时也要同步加进来。
- 本版本 Next.js 有 breaking change，写代码前先读 `node_modules/next/dist/docs/` 里对应指南，别照搬老版本记忆。

## 七、常用命令

```bash
pnpm dev           # 启动开发服务器
pnpm build         # 生产构建
pnpm lint          # oxlint（配置见 .oxlintrc.json）
pnpm typecheck     # 类型检查（tsc --noEmit）
pnpm test          # 跑一遍测试（vitest run）
pnpm test:watch    # 测试 watch 模式

node --env-file=.env scripts/test-thinking.ts          # enable_thinking 的 A/B 实测（看原始请求 body 与 reasoning_content）
node --env-file=.env scripts/test-model-options.ts     # 验 search/thinking 开关是否真进了请求体
node --env-file=.env scripts/thinking-middleware.ts    # middleware 按 context 改思考能力的原型
pnpm exec shadcn add button              # 新增 shadcn 组件（用本地已装的 shadcn 版本）
pnpm exec shadcn apply luma              # 切组件风格（preset 名不带 base- 前缀，写 base-luma 会报错）
pnpm exec shadcn add https://basecn.dev/r/drawer-base.json   # 装 basecn 的 drawer（覆盖 components/ui/drawer.tsx）
pnpm exec vitest run server/api/ai/middleware/model-max-limit.test.ts   # 只跑某个测试文件
```

> `scripts/` 下的脚本会真打模型、烧 token，跑之前确认 `.env` 有 `DASHSCOPE_API_KEY`。

## 八、代码风格约定

- 用 **oxlint**（配置见 `.oxlintrc.json`，替代原 ESLint）。改完跑 `pnpm lint`。
- **测试用 Vitest**（配置见 `vitest.config.ts`）：jsdom 环境 + `@vitejs/plugin-react` + `@/*` 别名；测试文件命名 `*.test.ts(x)`，用 `@testing-library/react` 渲染组件。
  - **测试文件不进版本库**：`.gitignore` 里有 `*.test.ts(x)` / `*.spec.ts(x)`，本地跑、不提交。改完代码自己跑一遍。
  - 测后端 agent / middleware 的用例，文件头要加 `// @vitest-environment node`（jsdom 里跑 langgraph 不便）。
  - **vitest 不加载 `.env`**（Next.js 会）。用例里要构建真模型，先手动 `process.loadEnvFile(".env")`，否则报 `Deepseek API key not found`。
- 路径别名 `@/*` 指向项目根（见 `tsconfig.json` 的 `paths`）。
- 表单/接口校验统一 zod，避免手写冗余判断。