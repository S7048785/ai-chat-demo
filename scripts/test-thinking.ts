/**
 * enable_thinking（深度思考）配置 A/B 实测。
 *
 * 测两个层面，缺一不可：
 * 1. 客户端：这个参数有没有真的被塞进请求 body（用自建 fetch 拦截原始请求）
 * 2. 服务端：平台认不认、有没有实际效果（看响应里有没有 reasoning_content）
 *
 * 判断依据永远是数据，不是模型自述（见 docs/ai-model-rules.md 第五节）。
 */
import { HumanMessage } from "@langchain/core/messages"
import { initChatModel } from "langchain"

const API_KEY = process.env.DASHSCOPE_API_KEY
const BASE_URL = "https://maas.qianwenaiapi.com/compatible-mode/v1"
const MODEL_NAME = "deepseek-v4.1-flash-1017"

if (!API_KEY) {
  console.error("❌ 缺少 DASHSCOPE_API_KEY")
  process.exit(1)
}

// 需要动脑但不需要联网的题，避免联网检索的噪声掩盖推理差异
const PROMPT = "一个笼子里鸡和兔共 35 个头、94 只脚。鸡和兔各几只？只给最终答案，不要过程。"

type Captured = Record<string, unknown> | null

const VARIANTS: { name: string; kwargs: Record<string, unknown> }[] = [
  { name: "A 基线（只有 enable_search）", kwargs: { enable_search: true } },
  { name: "B enable_thinking: false", kwargs: { enable_search: true, enable_thinking: false } },
  { name: "C enable_thinking: true", kwargs: { enable_search: true, enable_thinking: true } },
]

const brief = (text: unknown, max = 120) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max)}…` : t || "(空)"
}

/** 建模型，并把原始请求 body 抓下来 */
const build = async (kwargs: Record<string, unknown>) => {
  let captured: Captured = null
  const spyFetch: typeof fetch = (input, init) => {
    try {
      if (typeof init?.body === "string") captured = JSON.parse(init.body)
    } catch {
      // 非 JSON body 忽略
    }
    return fetch(input as RequestInfo, init)
  }

  const model = await initChatModel(MODEL_NAME, {
    modelProvider: "openai",
    apiKey: API_KEY,
    configuration: { baseURL: BASE_URL, fetch: spyFetch },
    modelKwargs: kwargs,
  })

  return { model, getCaptured: () => captured }
}

for (const v of VARIANTS) {
  console.log(`\n===== ${v.name} =====`)
  try {
    const { model, getCaptured } = await build(v.kwargs)
    const t0 = Date.now()
    const res = await model.invoke([new HumanMessage(PROMPT)])
    const ms = Date.now() - t0

    const body = getCaptured()
    console.log("请求 body 关键字段:", {
      model: body?.model,
      enable_search: body?.enable_search,
      enable_thinking: body?.enable_thinking,
      thinking: body?.thinking,
    })
    console.log("耗时:", `${ms}ms`)
    console.log("usage:", JSON.stringify(res.usage_metadata ?? null))

    const reasoning = res.additional_kwargs?.reasoning_content
    console.log(
      "reasoning_content:",
      typeof reasoning === "string" ? `${reasoning.length} 字符` : "字段不存在"
    )
    if (typeof reasoning === "string") console.log("  片段:", brief(reasoning, 160))
    console.log("additional_kwargs keys:", Object.keys(res.additional_kwargs ?? {}).join(",") || "(空)")
    console.log("回复:", brief(res.content))
  } catch (e) {
    const err = e as { message?: string; status?: number; response?: unknown }
    console.log("❌ 失败:", err?.message ?? e)
    if (err?.status) console.log("   HTTP:", err.status)
  }
}

// 流式再测一遍 B / C：思考内容在流里是逐块的 reasoning delta，非流式可能被合并或丢弃
for (const v of [VARIANTS[1], VARIANTS[2]]) {
  console.log(`\n----- 流式对照：${v.name} -----`)
  try {
    const { model } = await build(v.kwargs)
    const stream = await model.stream([new HumanMessage(PROMPT)])

    let text = ""
    let reasoning = ""
    let chunks = 0
    let firstAt = 0
    const t0 = Date.now()

    for await (const chunk of stream) {
      if (!firstAt) firstAt = Date.now() - t0
      chunks += 1
      const r = chunk.additional_kwargs?.reasoning_content
      if (typeof r === "string") reasoning += r
      if (typeof chunk.content === "string") text += chunk.content
    }

    console.log(`首块 ${firstAt}ms / 共 ${chunks} 块 / 总 ${Date.now() - t0}ms`)
    console.log("reasoning 累计:", `${reasoning.length} 字符`)
    console.log("正文:", brief(text))
  } catch (e) {
    console.log("❌ 流式失败:", (e as { message?: string })?.message ?? e)
  }
}

// ---------- 延迟重复取样：关掉思考到底快多少（单次样本受网络抖动影响，取 3 次）----------
const timeIt = async (label: string, kwargs: Record<string, unknown>, rounds = 3) => {
  const samples: number[] = []
  let withReasoning = 0

  for (let i = 0; i < rounds; i += 1) {
    const { model } = await build(kwargs)
    const t0 = Date.now()
    const res = await model.invoke([new HumanMessage(PROMPT)])
    samples.push(Date.now() - t0)
    if (typeof res.additional_kwargs?.reasoning_content === "string") withReasoning += 1
  }

  const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
  console.log(`${label}: 平均 ${avg}ms（${samples.join(" / ")}ms） · 带思考 ${withReasoning}/${rounds}`)
}

console.log("\n----- 延迟重复取样（各 3 次） -----")
await timeIt("B 关闭思考", VARIANTS[1].kwargs)
await timeIt("C 开启思考", VARIANTS[2].kwargs)

console.log("\n=== 测试完成 ===")
