/**
 * 用 middleware 的 wrapModelCall 按 runtime context 动态改思考能力。
 *
 * 跑法：
 *   node --env-file=.env scripts/thinking-middleware.ts
 *
 * context 部分照文档 custom middleware 的 Custom context 一节：
 * https://docs.langchain.com/oss/javascript/langchain/middleware/custom#custom-context
 * - context 是 per-invocation 的只读元数据，不落 state、不进 checkpoint
 * - schema 里不给 default/optional 的字段，TS 会强制 invoke 时必须传
 *
 * 改模型参数不换实例：`initChatModel` 的 `configurableFields` 声明哪些构造参数
 * 允许运行时覆盖，`withConfig` 把这次的 `modelKwargs` 并进默认配置后交给 handler。
 * 底层真实模型由 ConfigurableModel 的实例缓存按参数自动复用。
 *
 * 不能用的写法：`model.bind({ enable_thinking })` —— bind 的参数只进 invoke 的
 * options，而 OpenAI 兼容实现的请求体只取白名单字段和 `this.modelKwargs`，
 * 顶层任意 key 到不了请求体。
 */
import { HumanMessage } from "@langchain/core/messages"
import { createAgent, createMiddleware, initChatModel } from "langchain"
import { z } from "zod"

// ------------------------------------------------------------ 模型配置

const API_KEY = process.env.DASHSCOPE_API_KEY
const BASE_URL = "https://maas.qianwenaiapi.com/compatible-mode/v1"
const MODEL_NAME = "deepseek-v4.1-flash-1017"

if (!API_KEY) {
  console.error("❌ 缺少 DASHSCOPE_API_KEY")
  process.exit(1)
}

/** 与思考无关的固定 modelKwargs（照 server/api/ai/agent.ts 的配置），覆盖时一起带上，别丢联网 */
const BASE_MODEL_KWARGS = { enable_search: true }

const createModel = () =>
  initChatModel(MODEL_NAME, {
    // 必须 "deepseek"：决定 chunk 上的 response_metadata.model_provider，
    // 写 "openai" 会让思考链静默失效（docs/ai-reasoning.md）
    modelProvider: "deepseek",
    apiKey: API_KEY,
    configuration: { baseURL: BASE_URL },
    // 允许运行时覆盖 modelKwargs —— 少了这行，withConfig 的覆盖会被静默过滤掉
    configurableFields: ["modelKwargs"],
    modelKwargs: BASE_MODEL_KWARGS,
  })

// ------------------------------------------------------------ middleware

/** 必填字段：invoke 时不传 context 会在编译期报错，因此钩子里不用再兜底 */
const contextSchema = z.object({
  thinking: z.boolean(),
})

type ThinkingContext = z.infer<typeof contextSchema>

/**
 * `AgentLanguageModelLike` 是宽类型（RunnableInterface），没声明 withConfig；
 * 而 createAgent 的 model 是 ConfigurableModel，一定有这个方法。用窄类型表达这一点。
 */
type ConfigurableModelLike = {
  withConfig: (config: { configurable: Record<string, unknown> }) => unknown
}

const createThinkingMiddleware = (baseKwargs: Record<string, unknown> = {}) =>
  createMiddleware({
    name: "ThinkingControl",
    contextSchema,
    wrapModelCall: (request, handler) => {
      const { thinking } = request.runtime.context as ThinkingContext

      const model = (request.model as unknown as ConfigurableModelLike).withConfig({
        configurable: {
          modelKwargs: { ...baseKwargs, enable_thinking: thinking },
        },
      })

      return handler({ ...request, model: model as typeof request.model })
    },
  })

// ------------------------------------------------------------ 演示

/** 需要动脑但不需要联网的题，避免联网检索的噪声掩盖推理差异 */
const PROMPT = "一个笼子里鸡和兔共 35 个头、94 只脚。鸡和兔各几只？只给最终答案，不要过程。"

const brief = (text: unknown, max = 100) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max)}…` : t || "(空)"
}

const agent = createAgent({
  model: await createModel(),
  contextSchema,
  middleware: [createThinkingMiddleware(BASE_MODEL_KWARGS)],
})

for (const thinking of [true, false]) {
  console.log(`\n===== thinking=${thinking} =====`)
  try {
    const t0 = Date.now()
    const result = await agent.invoke(
      { messages: [new HumanMessage(PROMPT)] },
      { context: { thinking } }
    )
    const ms = Date.now() - t0

    const messages = (result as { messages?: unknown[] }).messages ?? []
    const lastAi = [...messages]
      .reverse()
      .find((m) => (m as { type?: string }).type === "ai") as
      | {
          content?: unknown
          additional_kwargs?: { reasoning_content?: unknown }
          usage_metadata?: { output_token_details?: { reasoning?: number } }
          response_metadata?: { model_provider?: string }
        }
      | undefined

    const reasoning = lastAi?.additional_kwargs?.reasoning_content

    console.log("耗时:", `${ms}ms`)
    console.log("model_provider:", lastAi?.response_metadata?.model_provider ?? "(无)")
    console.log(
      "reasoning_content:",
      typeof reasoning === "string" ? `${reasoning.length} 字符` : "字段不存在"
    )
    console.log("reasoning tokens:", lastAi?.usage_metadata?.output_token_details?.reasoning ?? 0)
    if (typeof reasoning === "string") console.log("  片段:", brief(reasoning, 120))
    console.log("回复:", brief(lastAi?.content))
  } catch (e) {
    const err = e as { message?: string; status?: number }
    console.log("❌ 失败:", err?.message ?? e)
    if (err?.status) console.log("   HTTP:", err.status)
  }
}

console.log("\n判断依据看 reasoning_content 与 reasoning tokens，不看模型自述。")
