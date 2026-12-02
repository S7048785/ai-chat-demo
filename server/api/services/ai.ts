import {
  createModelOptionsMiddleware,
  modelOptionsContextSchema,
} from "@/server/api/middleware/model-options"
import type { ChatRequest, ChatStreamRequest } from "@/server/api/schemas/ai"
import { CheckpointerService } from "@/server/api/services/checkpointer"
import { toBaseMessages } from "@ai-sdk/langchain"
import { type BaseMessage, type ContentBlock } from "@langchain/core/messages"
import { createAgent, initChatModel } from "langchain"
import type { UIMessage } from "ai"
import { createModelMaxLimitMiddleware } from "@/server/api/middleware/model-max-limit"

/**
 * AI 业务层：真正调用模型服务的逻辑。
 *
 * 设计约定：
 * - 纯业务，不 import Hono 的 Context，只依赖 schema 推导出的类型。
 * - 用 abstract class 作「静态方法容器」：abstract 表示禁止实例化，
 *   所有方法都是 static，单例用 static 私有字段承载。
 */
export abstract class AiService {
  // 惰性单例：模型初始化是异步的，首次调用时才真正创建 agent。
  // 创建后缓存，后续请求复用同一个 agent（含同一个 checkpointer 连接）。
  private static agentPromise: ReturnType<typeof AiService.buildAgent> | null = null

  private static async createModel() {
    return initChatModel("deepseek-v4.1-flash-1017", {
      /**
       * 必须是 "deepseek"（加载 ChatDeepSeek），不能写 "openai"。
       *
       * 思考内容能不能被识别，取决于每个流式 chunk 上的
       * `response_metadata.model_provider` 这个标签：
       * - `@langchain/openai` 的转换器把它**硬编码**成 "openai"，core 于是用
       *   ChatOpenAITranslator —— 它只认 `additional_kwargs.reasoning.summary`，
       *   完全不理 deepseek 写的 `reasoning_content`，结局是前端思考块空白。
       * - `ChatDeepSeek` 覆写了 chunk 转换、写入 "deepseek"，core 才会用
       *   ChatDeepSeekTranslator 把 `reasoning_content` 翻成 reasoning 内容块，
       *   而这是 `@ai-sdk/langchain` 适配器唯一认可的形态。
       *
       * 端点是 OpenAI 兼容协议，所以 `configuration.baseURL` 必须覆盖掉
       * ChatDeepSeek 默认的 api.deepseek.com。详见 docs/ai-reasoning.md。
       */
      modelProvider: "deepseek",
      apiKey: process.env.DASHSCOPE_API_KEY,
      configuration: {
        baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
      },
      // 联网搜索与思考开关都是 modelKwargs 里的参数，基线值给「都开」，
      // 实际每轮由 middleware 按 context 覆盖；覆盖失效时也能回落到基线，不会静默关掉能力。
      modelKwargs: {
        enable_search: true,
        enable_thinking: true,
      },
      // 允许 middleware 在运行时覆盖 modelKwargs（思考 / 联网开关）。
      // 不声明这个字段，withConfig 传进来的参数会被 ConfigurableModel 静默过滤掉。
      configurableFields: ["modelKwargs"],
    })
  }

  private static async buildAgent() {
    return createAgent({
      model: await AiService.createModel(),
      // context 契约与 middleware 共用同一份 schema，保证 streamChat 传 context 时类型对得上
      contextSchema: modelOptionsContextSchema,
      // 动态开关：按 context 里的 search / thinking 覆盖本轮请求的 enable_search / enable_thinking
      middleware: [createModelOptionsMiddleware(), createModelMaxLimitMiddleware(2)],
      // 挂载 SQLite checkpointer：会话记忆存本地 SQLite，重启不丢
      checkpointer: CheckpointerService.getCheckpointer(),
      // systemPrompt: systemPrompt,

    })
  }

  private static getAgent() {
    if (!AiService.agentPromise) {
      AiService.agentPromise = AiService.buildAgent()
    }
    return AiService.agentPromise
  }

  /**
   * 获取 agent 实例（供路由层做 AI SDK 协议桥接使用）。
   * agent 是惰性单例，含同一个 checkpointer。
   */
  static async getInstance() {
    return AiService.getAgent()
  }

  /**
   * 流式对话：接收 AI SDK 协议的 UIMessage（前端只放最后一条 user 消息），
   * 用官方的 toBaseMessages 转成 LangChain 消息后交给 agent 逐 token 输出。
   *
   * 为什么转换后只取「最后一条 human」，而不是把 input.messages 全量喂给 agent：
   * toBaseMessages 不保留 UIMessage 的 id，而 LangGraph 的 messages reducer 靠 id 去重，
   * 没有 id 就当场生成新 UUID 并追加。全量上传会让 checkpoint 里的历史每轮再存一份，
   * 模型下一轮就会读到重复的问答对。历史仍由 checkpointer 按 thread_id 维护。
   *
   * thread_id 由客户端生成并传入，服务端直接使用（不做生成/返回）。
   */
  static async streamChat(input: ChatStreamRequest, threadId: string) {
    const agent = await AiService.getAgent()

    const messages = await toBaseMessages(input.messages)
    const lastHuman = [...messages].reverse().find((m) => m.type === "human")
    if (!lastHuman) {
      throw new Error("chat-stream 请求里没有 user 消息")
    }

    // streamMode: ["messages"] 产出 AIMessageChunk 逐 token 流
    return agent.stream(
      { messages: [lastHuman] },
      {
        streamMode: ["messages"],
        configurable: { thread_id: threadId },
        // 本轮是否开思考 / 联网由接口参数决定，middleware 据此覆盖请求的 enable_*
        context: { thinking: input.thinking, search: input.search },
      }
    )
  }

  /**
   * 取最后一条 user 消息的纯文本（拼接所有 text part）。
   * 供路由层生成会话标题等只需要文本的场景使用。
   */
  static getUserText(messages: UIMessage[]): string {
    const lastUser = [...messages].reverse().find((m) => m.role === "user")
    const texts: string[] = []
    for (const part of lastUser?.parts ?? []) {
      if (part.type === "text") texts.push(part.text)
    }
    return texts.join("")
  }

  /**
   * 读取某个会话的历史消息（供侧边栏切换会话时回显）。
   *
   * 从 checkpointer 读最新 checkpoint 的 messages channel，
   * 转成前端可渲染的 { role, content, images, reasoning } 数组。
   */
  static async getHistory(threadId: string) {
    // 直接读 checkpointer，绕开 createAgent 里 getState 的 @internal/never 类型问题。
    // getTuple 是 BaseCheckpointSaver 的公开稳定接口，返回最新 checkpoint。
    const checkpointer = CheckpointerService.getCheckpointer()
    const tuple = await checkpointer.getTuple({ configurable: { thread_id: threadId } })

    // channel_values 是 checkpointer 的泛化存储，值统一标 unknown，这里收窄成真实的消息类型。
    const rawMessages = (tuple?.checkpoint.channel_values.messages as BaseMessage[] | undefined) ?? []

    // LangGraph 消息 → 前端格式：role + 文本 + 图片公网 url 列表 + 思考内容
    return rawMessages
      .map(
        (
          msg
        ): {
          role: "user" | "assistant"
          content: string
          images: string[]
          reasoning: string
        } | null => {
          const role = msg.type === "human" ? "user" : msg.type === "ai" ? "assistant" : null
          if (!role) return null
          // content 可能是纯字符串，也可能是 ContentBlock 数组（多模态/分段），统一摊平成文本
          const content =
            typeof msg.content === "string"
              ? msg.content
              : msg.content
                  .map((part: ContentBlock) => ("text" in part ? part.text : ""))
                  .join("")

          // 思考链：checkpoint 里存的是 additional_kwargs.reasoning_content（完整文本，
          // 随 AIMessageChunk.concat 拼接落盘），而 contentBlocks 由 core 按
          // model_provider 现算，会把它翻成 reasoning 块（可能不止一个）。
          // 统一从 contentBlocks 取，和实时流共用同一套翻译器，只有一条规则要记。
          const reasoning = msg.contentBlocks
            .filter((part) => part.type === "reasoning")
            .map((part) => (part as { reasoning?: unknown }).reasoning)
            .filter((text): text is string => typeof text === "string")
            .join("")

          // 图片块形如 { type: "image", url }：上传 OSS 后传的是公网 url，不是 base64，
          // 所以直接从块里取 url 回显（历史消息刷新后也能看到图）
          const images: string[] = []
          if (typeof msg.content !== "string") {
            for (const part of msg.content) {
              if (part.type !== "image") continue
              const url = (part as { url?: unknown }).url
              if (typeof url === "string") images.push(url)
            }
          }

          return { role, content, images, reasoning }
        }
      )
      .filter(
        (
          m
        ): m is {
          role: "user" | "assistant"
          content: string
          images: string[]
          reasoning: string
        } => m !== null
      )
  }

  /**
   * 删除某个会话的对话历史（清 SQLite checkpointer 里的 checkpoint）。
   *
   * 只清对话记忆，不碰会话清单（清单条目由 SessionStore.delete 负责）。
   * 供删除会话接口调用，与「清清单」一起完成完整删除。
   */
  static async deleteSession(threadId: string) {
    const checkpointer = CheckpointerService.getCheckpointer()
    await checkpointer.deleteThread(threadId)
  }

  /**
   * 批量删除多个会话的对话历史（批量管理用）。
   *
   * 刻意串行 await，不用 Promise.all：checkpointer 是同一个 SQLite 文件，
   * 并发写容易撞 SQLITE_BUSY；会话数量本身是人点出来的，串行开销可忽略。
   */
  static async deleteSessions(threadIds: string[]) {
    const checkpointer = CheckpointerService.getCheckpointer()
    for (const threadId of threadIds) {
      await checkpointer.deleteThread(threadId)
    }
  }

  static async chat(input: ChatRequest, threadId: string) {
    const agent = await AiService.getAgent()

    // 以 thread_id 作为会话隔离键调用 agent：
    // - 相同 thread_id → checkpointer 自动载入历史，续上上下文
    // - 不同 thread_id → 各自独立的记忆
    // context 必填（middleware 的 contextSchema 没有默认值）：非流式端点没有开关参数，固定都开
    const result = await agent.invoke(
      { messages: [{ role: "user", content: input.text }] },
      { configurable: { thread_id: threadId }, context: { thinking: true, search: true } }
    )

    // 取最后一条 AI 回复作为本次输出
    const messages = result.messages ?? []
    const lastAIMessage = [...messages]
      .reverse()
      .find((m) => (m as { type?: string }).type === "ai")

    const text =
      typeof lastAIMessage?.content === "string"
        ? lastAIMessage.content
        : JSON.stringify(lastAIMessage?.content ?? "")

    return {
      text,
      img_url: input.img_url,
    }
  }
}