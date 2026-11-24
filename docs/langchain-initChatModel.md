# LangChain `initChatModel` 使用笔记

> 基于 `@langchain/openai@1.8.5` + `langchain@1.6.7`，接千问/阿里百炼兼容端点实测。
> 环境变量：`DASHSCOPE_API_KEY`（阿里百炼 key）。

## 一、`initChatModel` 是什么

一个**统一入口**，根据模型名推断 provider 并实例化对应的 Chat Model，让你不用记住每个 provider 各自的类名。

```ts
import { initChatModel } from "langchain"   // 主入口直接导出

const model = await initChatModel("deepseek-v4.1-flash-1017", {
  modelProvider: "openai",
  apiKey: process.env.DASHSCOPE_API_KEY,
  configuration: { baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1" },
})
```

**两个易错点：**

1. `initChatModel` 从 `langchain` 主入口导入即可（已 re-export），**不要**写成 `langchain/chat_models`（不带 `universal`，会报 `Cannot find module`）。
2. 我们接的是 OpenAI 兼容端点，必须显式写 `modelProvider: "openai"`。否则模型名带 `deepseek` 会被推断成 `deepseek` provider，去找没安装的 `@langchain/deepseek` 包。

## 二、参数到底怎么传（本次最大坑）

`initChatModel` 的第二参数字段会被**原样展开**传给底层 provider 的构造器（源码：`new ChatOpenAI({ model, ...passedParams })`）。

但 `@langchain/openai@1.8.x` 有个 **breaking change**：

| 参数 | 正确写法 | 错误写法（会静默失效） |
|---|---|---|
| 端点地址 | `configuration: { baseURL: "..." }` | ~~`baseURL: "..."`（顶层）~~ |
| API key | `apiKey: "..."` | — |
| 非标准参数（如千问的联网） | `modelKwargs: { enable_search: true }` | ~~直接顶层 `enable_search`~~ |

> 顶层 `baseURL` 会被**静默丢弃**，请求发到 OpenAI 官方 → 报 OpenAI 的 401，极具迷惑性。
> Python / 旧版 JS 的 `base_url`、`extra_body` 写法在新版 JS 里不适用。

**字段对应关系：**

- `configuration`：透传给底层 OpenAI SDK 客户端（`baseURL`、`timeout` 等连接层配置）。
- `modelKwargs`：透传进**请求 body** 的额外字段（源码 `...this.modelKwargs` 展开），用于框架没显式定义、但平台 API 支持的参数。

## 三、三个能力示例

```ts
// 1. 基础对话
const res = await model.invoke([
  new SystemMessage("你是简洁的助手，用中文回答。"),
  new HumanMessage("1+1 等于几？"),
])
console.log(res.content)

// 2. 联网搜索（千问平台：modelKwargs 里开 enable_search）
const searchModel = await initChatModel("deepseek-v4.1-flash-1017", {
  modelProvider: "openai",
  apiKey: process.env.DASHSCOPE_API_KEY,
  configuration: { baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1" },
  modelKwargs: { enable_search: true },
})
const r2 = await searchModel.invoke([new HumanMessage("杭州明天天气如何")])

// 3. 图片识别（多模态：content 传 text + image_url 块）
const r3 = await model.invoke([
  new HumanMessage({
    content: [
      { type: "text", text: "描述这张图片" },
      { type: "image_url", image_url: { url: "https://example.com/img.png" } },
    ],
  }),
])
```

## 四、实测结论

| 能力 | 是否支持 | 开启方式 |
|---|---|---|
| 基础对话 | ✅ | 默认 |
| 联网搜索 | ✅（平台提供，非模型内置） | `modelKwargs: { enable_search: true }` |
| 图片识别 | ✅（模型原生多模态） | 默认，多模态消息 |

- `deepseek-v4.1-flash-1017` 模型本身**不内置联网**（知识截止 2024-06），联网靠平台 `enable_search` 检索注入。

## 五、联网搜索（enable_search）实测验证

> 2026-11-25 实测，用于纠正一个容易误判的点。

### 结论：`enable_search` 对这个模型是生效的

`deepseek-v4.1-flash-1017` + `maas.qianwenaiapi.com` 端点 + `enable_search: true`，联网检索**确实被触发**。

A/B 对照（同一问题，开 vs 关）：

| 场景 | `prompt_tokens` | 表现 |
|---|---|---|
| 关闭 `enable_search` | 49 | "无法获取实时天气，建议看天气 App" |
| 开启 `enable_search` | 6675 | 给出具体天气 + 引用标注 `[1][4][6]` |

`prompt_tokens` 从 49 → 6675，说明端点注入了联网检索资料，模型据此作答并带引用。

### 容易误判的点（重要）

联网搜索返回的是**检索到的预报/资料**，不是"逐分钟实时观测"。如果你问"此刻的实时温度"，模型会诚实地说"这是预报不是实况、我无法核实当前分钟级数据"——**这不能解读成"没联网"**。判断是否联网的正确依据是看 `prompt_tokens` 是否大幅增加（有检索注入）以及回答是否带 `[n]` 引用标注。

### 传参位置

- OpenAI 兼容 Chat Completions 接口，`enable_search` 是**请求 body 顶层字段**。
- 在 LangChain 里用 `modelKwargs` 透传即可（会展开进 body 顶层，实测生效）。
- 换 `import { initChatModel } from "langchain/chat_models/universal"` 与主入口 `langchain` 是**同一个函数**，无区别，不必换。

### 端点差异（另一个坑）

- 项目当前用的：`https://maas.qianwenaiapi.com/compatible-mode/v1`（✅ `deepseek-v4.1-flash-1017` 联网可用，`enable_search` 开/关 A/B：`prompt_tokens` 49→7074）。
- 官方文档新版写的是带 WorkspaceId 的 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，需要真实工作空间 ID，本项目未配置、且直连被网络环境挡。
- 注意：`qwen-plus` 在这些端点上返回"知识截止 2024"且不触发检索，但 `deepseek-v4.1-flash-1017` 触发正常——联网检索的可用性**跟模型名绑定**，换模型名前需先 A/B 验证。

## 六、调试技巧

报 401 时看**错误文案**判断请求发到了哪：

- `platform.openai.com` → baseURL 没生效（发到了 OpenAI 官方）。
- `help.aliyun.com/model-studio` → baseURL 生效了，是 key 本身无效。
