/**
 * LangChain initChatModel 快速连通性测试。
 *
 * 测试三个能力：
 * 1. 基础对话 —— 能否通过 initChatModel 建立连接并正常对话
 * 2. 联网能力 —— 用 enable_search 开启联网搜索，问"实时信息"问题
 * 3. 图片识别 —— 用多模态消息（text + image_url）看能否描述图片
 *
 * 运行方式：bun scripts/test-langchain.ts
 */
import { HumanMessage, SystemMessage } from "@langchain/core/messages"
import { initChatModel } from "langchain"

const API_KEY = process.env.DASHSCOPE_API_KEY
const BASE_URL = "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1"
const MODEL_NAME = "deepseek-v4.1-flash-1017"

// 测试图片 URL
const IMAGE_URL =
  "https://ts1.tc.mm.bing.net/th/id/OIP-C.4RUoe65R8OkSjSY9CaMSfwHaFJ?r=0&rs=1&pid=ImgDetMain&o=7&rm=3"

if (!API_KEY) {
  console.error("❌ 缺少环境变量 DASHSCOPE_API_KEY，请在 .env 中配置")
  process.exit(1)
}

// initChatModel 会从模型名推断 provider，但我们的端点是 OpenAI 兼容格式，
// 所以显式指定 modelProvider: "openai"，并把 apiKey 透传给 ChatOpenAI。
// 注意：@langchain/openai 1.8.x 中 baseURL 必须放进 configuration 对象，
// 不能作为顶层字段（顶层 baseURL 会被静默丢弃，导致请求发到 OpenAI 官方）。
const model = await initChatModel(MODEL_NAME, {
  modelProvider: "openai",
  apiKey: API_KEY,
  configuration: {
    baseURL: BASE_URL,
  },
})

// 联网模型：通过 modelKwargs 透传 enable_search 这个千问平台特有参数。
// modelKwargs 里的 key 会被原样展开进请求 body，用于承载框架未显式定义的字段。
const searchModel = await initChatModel(MODEL_NAME, {
  modelProvider: "openai",
  apiKey: API_KEY,
  configuration: {
    baseURL: BASE_URL,
  },
  modelKwargs: {
    // 百炼大模型文档中是这样的用法，但是在deepseek官方文档里不是的
    enable_search: true,
  },
})

console.log(`\n=== 模型已初始化：${MODEL_NAME} ===\n`)

// ---------- 测试 1：基础对话 ----------
async function testChat() {
  console.log("--- 测试 1：基础对话 ---")
  const res = await model.invoke([
    new SystemMessage("你是一个简洁的助手，用中文回答。"),
    new HumanMessage("用一句话介绍你自己，并回答 1+1 等于几？"),
  ])
  console.log("✅ 回复：", res.content, "\n")
}

// ---------- 测试 2：联网能力（enable_search） ----------
async function testInternet() {
  console.log("--- 测试 2：联网能力（enable_search: true）---")
  const res = await searchModel.invoke([
    new HumanMessage(
      "杭州明天（相对于今天）的天气怎么样？请给出具体的气温和天气状况。如果你真的能联网搜索，请给出实时信息。"
    ),
  ])
  console.log("✅ 回复：", res.content, "\n")
}

// ---------- 测试 3：图片识别 ----------
async function testVision() {
  console.log("--- 测试 3：图片识别 ---")
  try {
    const res = await model.invoke([
      new HumanMessage({
        content: [
          { type: "text", text: "请描述这张图片里有什么内容。" },
          { type: "image_url", image_url: { url: IMAGE_URL } },
        ],
      }),
    ])
    console.log("✅ 回复：", res.content, "\n")
  } catch (e: any) {
    console.log("❌ 图片识别失败：", e?.message ?? e, "\n")
  }
}

// 依次执行，隔离失败不互相影响
try {
  await testChat()
} catch (e: any) {
  console.log("❌ 基础对话失败：", e?.message ?? e, "\n")
}

try {
  await testInternet()
} catch (e: any) {
  console.log("❌ 联网测试失败：", e?.message ?? e, "\n")
}

try {
  await testVision()
} catch (e: any) {
  console.log("❌ 图片识别失败：", e?.message ?? e, "\n")
}

console.log("=== 测试完成 ===\n")
