> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# AI 模型与联网搜索硬规则

> 本文件是 AI 模型初始化和联网搜索的**强制约定**，踩过坑、被用户痛骂过，改动前必读。
> 详细技术笔记见 `docs/langchain-initChatModel.md`。

## 一、固定配置（不许擅自改）

| 项 | 值 |
|---|---|
| 模型 | `deepseek-v4.1-flash-1017` |
| 端点 | `https://maas.qianwenaiapi.com/compatible-mode/v1` |
| API key | `DASHSCOPE_API_KEY` |
| 联网开关 | `modelKwargs: { enable_search: true }` |
| 深度思考开关 | `modelKwargs: { enable_thinking: true }`（**模型默认就开着**，写 true 是为了让前端思考链有数据；见第六、七节） |

**模型固定是 deepseek，端点固定是上面的 URL。** 不要擅自换成 qwen 系列或别的模型/端点——用户明确只用 deepseek，换模型会被骂。

## 二、联网搜索必须开启

`initChatModel` 里**必须**带 `modelKwargs: { enable_search: true }`，否则模型不联网、只会凭训练数据编造结果。

这个配置**缺失过**、被用户发现并痛骂过，永远不要再丢。

## 三、判断"联网是否生效"的正确方法

看响应的 **`prompt_tokens`**：

| 场景 | `prompt_tokens` | 表现 |
|---|---|---|
| 关闭 `enable_search` | ~49 | 模型答不上来，让你自己查 |
| 开启 `enable_search` | ~7000 | 注入联网检索资料，回答带 `[n]` 引用标注 |

依据是 `prompt_tokens` 是否大幅飙升，**不是模型自述**。

## 四、别被"模型说无法联网"误导

联网搜回来的是**预报/资料**，不是逐分钟实时实况。

你问"此刻实时温度"，模型会诚实地说"这是预报不是实况、我无法核实当前分钟级数据"——**这不是没联网**，是它对自己能力的诚实澄清。判断依据永远是 `prompt_tokens`，不是模型的一句话。

## 五、改配置前必须先 A/B 实测

改端点 / 模型 / 联网配置前，先做 `enable_search` 开 vs 关的对照，对比 `prompt_tokens`，拿数据说话。

不要凭模型的一句话、或文档字面描述就下"生效/不生效"的结论。

## 六、深度思考（`enable_thinking`）实测结论

2026-11-27 用 `scripts/test-thinking.ts` 实测（鸡兔同笼题，A/B/C 三组 + 3 次重复取样）：

| 变体 | 请求体里的 `enable_thinking` | `reasoning_content` | `output_tokens` | `input_tokens` | 平均延迟 |
|---|---|---|---|---|---|
| A 基线（不传） | 缺失 | 有，171 字符 | 76（其中 reasoning 62） | 61 | — |
| B `false` | 有 | **无** | 13 | 35 | 606ms |
| C `true` | 有 | 有，149 字符 | 64（其中 reasoning 50） | 61 | 992ms |

结论：

- **参数有效**：客户端确实把它塞进了请求 body（用自建 `fetch` 拦截原始 body 验证），平台也认。
- **默认是开启的**：基线不传参数也会返回 `reasoning_content`。所以 `enable_thinking: false` 是显式关闭，不是冗余配置。
- **判断依据看响应字段，不看模型自述**：`additional_kwargs.reasoning_content` 有无 + `usage_metadata.output_token_details.reasoning` 是否为 0。
- 关闭后 `input_tokens` 从 61 降到 35 —— 开启思考时平台会在输入里注入约 26 token 的思考指令，这也是个旁证。
- 延迟约降 39%（992ms → 606ms），3 次采样稳定（905/925/1147 vs 592/603/623）。
- 流式下差异同样明显：关思考时 reasoning 累计 0 字符、块数约 7；开思考约 23–27 块。

> 注意：本测试用的是「不需要联网」的题目，`prompt_tokens` 远低于 7000，说明没有触发检索。**不能用这组数据判断联网状态**，联网仍按第三节看 `prompt_tokens` 是否飙升。

## 七、当前取舍：为了思考链，已改回 `enable_thinking: true`

2026-11-27 晚接前端思考链（`Trace` / Reasoning 组件）时，把配置从 `false` 改回了 `true`。
原因：思考链要渲染，流里必须真的有 `reasoning` part，关掉后就完全没有数据。

- 代价就是第六节的实测差距：每轮多约 40% 延迟、多出 reasoning token。
- 如果哪天觉得慢、又不看思考链了，把 `enable_thinking` 改回 `false` 即可，
  前端组件会自动不渲染（没有 reasoning part 就没有 `Trace` 那一行）。
- 渲染链路和踩坑细节见 `docs/ai-reasoning.md`。
