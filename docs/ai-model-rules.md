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
