import { CheckpointerService } from "@/server/api/ai/checkpointer"
import { createModelMaxLimitMiddleware } from "@/server/api/ai/middleware/model-max-limit"
import {
  createModelOptionsMiddleware,
  modelOptionsContextSchema,
} from "@/server/api/ai/middleware/model-options"
import { createAgent, initChatModel } from "langchain"

/**
 * LangChain agent 的组装层：模型实例 + middleware 链 + checkpointer。
 *
 * 与 ai-service.ts 的分工：
 * - 本文件只管「agent 怎么搭出来」——模型端点、思考/联网基线、middleware 顺序、记忆挂载。
 *   改这里等于改所有对话的行为，动手前先读 `ROLE.md` 第二节与 `docs/ai-model-rules.md`。
 * - ai-service.ts 只管「agent 怎么被调用」——chat / streamChat / 历史读写，不碰模型配置。
 */
export abstract class AgentFactory {
  // 惰性单例：模型初始化是异步的，首次调用时才真正创建 agent。
  // 创建后缓存，后续请求复用同一个 agent（含同一个 checkpointer 连接）。
  private static agentPromise: ReturnType<typeof AgentFactory.buildAgent> | null = null

  private static async createModel() {
    return initChatModel("deepseek-v4.1-flash-1017", {
      modelProvider: "deepseek",
      apiKey: process.env.DASHSCOPE_API_KEY,
      configuration: {
        baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
      },
      // 联网搜索与思考开关都是 modelKwargs 里的参数，基线值给「都开」，
      // 实际每轮由 middleware 按 context 覆盖；覆盖失效时也能回落到基线，不会静默关掉能力。
      modelKwargs: {
        enable_search: false,
        enable_thinking: false,
      },
      // 允许 middleware 在运行时覆盖 modelKwargs（思考 / 联网开关）。
      // 不声明这个字段，withConfig 传进来的参数会被 ConfigurableModel 静默过滤掉。
      configurableFields: ["modelKwargs"],
    })
  }

  private static async buildAgent() {
    return createAgent({
      model: await AgentFactory.createModel(),
      // context 契约与 middleware 共用同一份 schema，保证 streamChat 传 context 时类型对得上
      contextSchema: modelOptionsContextSchema,
      // 动态开关：按 context 里的 search / thinking 覆盖本轮请求的 enable_search / enable_thinking
      // 调用次数上限：按 thread 累计，超出后在 beforeModel 拦下并 jumpTo end
      middleware: [createModelOptionsMiddleware(), createModelMaxLimitMiddleware(2)],
      // 挂载 SQLite checkpointer：会话记忆存本地 SQLite，重启不丢。
      // 同时也是 createModelMaxLimitMiddleware 计数能跨请求累计的前提。
      checkpointer: CheckpointerService.getCheckpointer(),
      // systemPrompt: systemPrompt,
    })
  }

  /** 取 agent 单例（首次调用时才初始化模型并建图） */
  static getAgent() {
    if (!AgentFactory.agentPromise) {
      AgentFactory.agentPromise = AgentFactory.buildAgent()
    }
    return AgentFactory.agentPromise
  }
}
