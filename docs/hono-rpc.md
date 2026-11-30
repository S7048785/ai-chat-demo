# Hono RPC 使用笔记

> 基于 `hono@4.13` + `hono/client`，在 Next.js（App Router）里实现前后端类型安全调用。
> 原理：后端 Hono 应用的类型（`typeof app`）直接流向前端 `hc` 客户端，编译期校验参数与返回值。

## 一、Hono RPC 是什么

一句话：**让前端像调用本地函数一样调用后端接口，且全程类型安全**。

普通做法是前端 `fetch("/api/...")`，URL 手写、返回类型手写，前后端契约靠"自觉对齐"——路径拼错、字段名改了，要到运行时才知道。

Hono RPC 用 `hono/client` 的 `hc` 函数，把后端的路由类型「透传」给前端。后端改字段、改路径，前端**编译期**就报错，不用等跑起来。

```ts
// 前端调用（有类型提示 + 编译期校验）
const res = await client.api.ai.sessions.$get()
const data = await res.json()   // data 的类型由后端 c.json() 自动推导
```

## 二、核心概念：Schema 与 AppType

Hono 的类型系统里，每个路由的**输入/输出类型**记录在「Schema」里：

- `c.json({ ... })` 的返回 → 输出类型
- `zValidator("json", schema)` 的入参 → 输入类型

`get()` / `post()` / `route()` 这些方法的**返回值**会携带合并后的 Schema。所以：

```ts
export type AppType = typeof app   // app 的类型 = 所有路由的 Schema 合集
```

`AppType` 就是前后端共享的「接口契约」，前端拿它来实例化 `hc`。

## 三、后端：导出 AppType

### 3.1 路由必须链式写（最大的坑）

Hono 的 `get()` / `post()` / `route()` **返回值才带 Schema**，`new Hono()` 实例本身 Schema 是空的 `{}`。

❌ 分步调用（返回值被丢弃 → 类型空）：

```ts
export const app = new Hono().basePath("/api")
app.route("/ai", aiRoutes)        // 返回值丢了
export type AppType = typeof app  // Schema 为空 → 前端 hc 推导成 unknown
```

✅ 链式调用（接住返回值）：

```ts
const routes = new Hono()
  .basePath("/api")
  .get("/hello", (c) => c.json({ message: "hi" }))
  .route("/ai", aiRoutes)
  .route("/oss", ossRoutes)

export const app = routes
export type AppType = typeof routes   // 含完整 Schema
```

子路由同样要链式：

```ts
export const aiRoutes = new Hono()
  .get("/sessions", (c) => c.json({ sessions: [...] }))
  .post("/chat", zValidator("json", chatSchema), async (c) => {
    const body = c.req.valid("json")   // 已校验 + 有类型
    return c.json({ ok: true })
  })
```

> 依据：Hono 官方文档「Using RPC with larger applications」——
> `const routes = app.route('/a', a).route('/b', b)`，再 `export type AppType = typeof routes`。

### 3.2 关键约束

- `AppType` 必须用**根 app** 的 `typeof`，不能用子路由的。
- `basePath("/api")` 放在根 app 上统一加，子路由不重复写前缀。

## 四、前端：创建 hc 客户端

```ts
// lib/api-client.ts（全局单例，不属于任何 feature）
import { hc } from "hono/client"
import type { AppType } from "@/server/api/index"

export const client = hc<AppType>("/")
```

- `AppType` 通过 `import type` 引入（纯类型，不拉运行时代码）。
- 后端已 `basePath("/api")`，baseUrl 传 `"/"` 即可，`client.api.ai.sessions` 自动映射到 `/api/ai/sessions`。
- **单例导出**，避免每次调用重复实例化。

## 五、调用方式

### 5.1 普通调用

```ts
const res = await client.api.ai.sessions.$get()
if (res.ok) {
  const data = await res.json()   // 类型自动推导
}
```

`res` 兼容标准 `fetch` 的 `Response`，所以 `res.ok`、`res.json()`、`res.status` 都能用。

### 5.2 带路径参数

```ts
// 后端：.get("/sessions/:threadId/messages", ...)
// 前端：占位符用 [":threadId"] 访问
const res = await client.api.ai.sessions[":threadId"].messages.$get({
  param: { threadId: id },
})
```

### 5.3 带请求体 / 查询参数

```ts
// JSON body + 路径参数（配合后端 zValidator("json", ...) + /:threadId）
await client.api.ai.chat[":threadId"].$post({
  param: { threadId: "xxx" },
  json: { text: "hi" },
})

// query 参数
await client.search.$get({ query: { keyword: "hono" } })
```

### 5.4 常用工具方法

```ts
client.posts.$url()                 // 生成 URL 对象（需传绝对 baseUrl）
client.posts.$path()                // 生成路径字符串（相对，无需绝对 URL）
client.posts[":id"].$url({ param: { id: "42" } })  // 带参 URL
```

## 六、类型推导（InferResponseType / InferRequestType）

```ts
import type { InferRequestType, InferResponseType } from "hono/client"

// 返回类型
type Res = InferResponseType<typeof client.api.ai.sessions.$get>

// 提取数组元素类型
type SessionItem = Res["sessions"][number]

// 请求类型（配合 zValidator 时能拿到入参结构；路径参数用 [":threadId"] 访问）
type Req = InferRequestType<typeof client.api.ai.chat[":threadId"].$post>
```

这样前端类型完全由后端推导，**删掉手写的重复 interface**，后端结构成为单一来源。

## 七、边界与限制

| 场景 | 建议 |
|---|---|
| 普通 JSON 接口 | ✅ 用 RPC，类型安全收益最大 |
| AI SDK / SSE 流式响应 | ❌ 别用 RPC——`hc` 会消费响应体、破坏流式协议，继续用 `DefaultChatTransport` 等原生 fetch |
| 文件上传（multipart） | 用 `zValidator("form", ...)`，前端 `$post({ form: ... })` 也能推导 |
| 全局错误处理 | RPC 默认不推断 `onError` 的错误返回，可用 `ApplyGlobalResponse` 补 |

## 八、进阶

### 8.1 全局响应类型（ApplyGlobalResponse）

```ts
import type { ApplyGlobalResponse } from "hono/client"

type AppWithErrors = ApplyGlobalResponse<
  typeof app,
  { 500: { json: { error: string } } }
>
const client = hc<AppWithErrors>("http://localhost")
```

### 8.2 类型安全解析（parseResponse）

```ts
import { parseResponse } from "hono/client"
const data = await parseResponse(client.hello.$get())  // 非 ok 自动抛错
```

### 8.3 性能：预编译客户端类型

路由多时，`tsserver` 每次实例化类型会变慢。可把类型计算前置到编译期：

```ts
import { hc } from "hono/client"
import type { AppType } from "@/server/api"

const _client = hc<AppType>("")           // 编译期算一次类型
export type Client = typeof _client

export const hcWithType = (...args: Parameters<typeof hc>): Client =>
  hc<AppType>(...args)
```

## 九、本项目落地情况

- 后端：`server/api/index.ts` 链式组装 + 导出 `AppType`；`ai.ts` / `oss.ts` 均链式写。
- 前端：`lib/api-client.ts` 单例 `hc<AppType>("/")`；`features/chat/types.ts` 用 `InferResponseType` 推导类型。
- 范围：`GET /ai/sessions`、`GET /ai/sessions/:id/messages` 走 RPC；`/ai/chat-stream/:threadId` 保持 AI SDK 流式。
