/**
 * 验证 search / thinking 两个开关是否真的进了请求体。
 *
 * 跑法：
 *   node --env-file=.env scripts/test-model-options.ts
 *
 * 判断依据是原始请求 body 里的 enable_search / enable_thinking，
 * 以及响应的 input_tokens —— 联网开启时会注入检索资料，input_tokens 会从约 50 涨到数千。
 *
 * 注意：middleware 与模型配置在这里内联了一份，和 server/api/ai/middleware/model-options.ts 保持一致。
 */
import { HumanMessage } from "@langchain/core/messages"
import { createAgent, createMiddleware, initChatModel } from "langchain"
import { z } from "zod"

const API_KEY = process.env.DASHSCOPE_API_KEY
if (!API_KEY) {
  console.error("❌ 缺少 DASHSCOPE_API_KEY")
  process.exit(1)
}

// ------------------------------------------------------------ 与 server middleware 一致

const BASE_MODEL_KWARGS = { enable_search: true }

const modelOptionsContextSchema = z.object({
  thinking: z.boolean(),
  search: z.boolean(),
})

type ModelOptionsContext = z.infer<typeof modelOptionsContextSchema>

type ConfigurableModelLike = {
  withConfig: (config: { configurable: Record<string, unknown> }) => unknown
}

const createModelOptionsMiddleware = (baseKwargs: Record<string, unknown> = {}) =>
  createMiddleware({
    name: "ModelOptions",
    contextSchema: modelOptionsContextSchema,
    wrapModelCall: (request, handler) => {
      const { thinking, search } = request.runtime.context as ModelOptionsContext

      const model = (request.model as unknown as ConfigurableModelLike).withConfig({
        configurable: {
          modelKwargs: { ...baseKwargs, enable_search: search, enable_thinking: thinking },
        },
      })

      return handler({ ...request, model: model as typeof request.model })
    },
  })

// ------------------------------------------------------------ 测试脚手架

const captured: Record<string, unknown>[] = []
const spyFetch: typeof fetch = async (input, init) => {
  if (typeof init?.body === "string") {
    try {
      captured.push(JSON.parse(init.body))
    } catch {
      // 非 JSON body 忽略
    }
  }
  return fetch(input as RequestInfo, init)
}

const agent = createAgent({
  model: await initChatModel("deepseek-v4.1-flash-1017", {
    modelProvider: "deepseek",
    apiKey: API_KEY,
    configuration: { baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1", fetch: spyFetch },
    configurableFields: ["modelKwargs"],
    modelKwargs: { ...BASE_MODEL_KWARGS, enable_thinking: true },
  }),
  contextSchema: modelOptionsContextSchema,
  middleware: [createModelOptionsMiddleware()],
})

const PROMPT = "今天杭州天气如何？只回答一句。"

const lastAi = (result: unknown) => {
  const messages = (result as { messages?: unknown[] }).messages ?? []
  return [...messages].reverse().find((m) => (m as { type?: string }).type === "ai") as
    | {
        content?: unknown
        usage_metadata?: { input_tokens?: number; output_token_details?: { reasoning?: number } }
      }
    | undefined
}

const brief = (text: unknown, max = 60) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max)}…` : t || "(空)"
}

interface Row {
  场景: string
  期望search: boolean
  body_enable_search: unknown
  body_enable_thinking: unknown
  input_tokens: unknown
  reasoning: unknown
  结果: string
}

const rows: Row[] = []
let failed = 0

const runCase = async (label: string, thinking: boolean, search: boolean) => {
  captured.length = 0
  const result = await agent.invoke(
    { messages: [new HumanMessage(PROMPT)] },
    { context: { thinking, search } }
  )
  const body = captured.at(-1) ?? {}
  const ai = lastAi(result)

  const bodyOk =
    body.enable_search === search &&
    body.enable_thinking === thinking

  if (!bodyOk) failed += 1

  rows.push({
    场景: label,
    期望search: search,
    body_enable_search: body.enable_search ?? "(未发送)",
    body_enable_thinking: body.enable_thinking ?? "(未发送)",
    input_tokens: ai?.usage_metadata?.input_tokens ?? "(无)",
    reasoning: ai?.usage_metadata?.output_token_details?.reasoning ?? 0,
    结果: bodyOk ? "PASS" : "FAIL",
  })

  console.log(`[${label}] 回复: ${brief(ai?.content)}`)
}

await runCase("搜索关 / 思考关", false, false)
await runCase("搜索开 / 思考关", false, true)
await runCase("搜索关 / 思考开", true, false)

console.log("\n=== 请求体开关核对 ===")
console.table(rows)

if (failed > 0) {
  console.error(`\n❌ ${failed} 个场景请求体与 context 不一致`)
  process.exit(1)
}
console.log("\n✅ 请求体的 enable_search / enable_thinking 与 context 完全一致")
