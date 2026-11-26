import type { ChatRequest } from "@/server/api/schemas/ai"
import { CheckpointerService } from "@/server/api/services/checkpointer"
import { HumanMessage, type BaseMessage, type ContentBlock } from "@langchain/core/messages"
import { createAgent, initChatModel } from "langchain"
import { systemPrompt } from "@/server/api/prompts/system"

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

  private static async buildAgent() {
    const model = await initChatModel("deepseek-v4.1-flash-1017", {
      modelProvider: "openai",
      apiKey: process.env.DASHSCOPE_API_KEY,
      configuration: {
        baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
      },
      // 开启联网搜索：enable_search 是百炼/千问平台特有参数，经 modelKwargs 原样透传进请求 body。
      modelKwargs: {
        enable_search: true,
      },
    })

    return createAgent({
      model,
      // 挂载 Redis checkpointer：会话记忆存 Redis，重启不丢、可跨实例共享
      checkpointer: await CheckpointerService.getCheckpointer(),
      systemPrompt: systemPrompt,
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
   * 流式对话：返回 agent 的逐 token 消息流（供路由层桥接成 AI SDK 协议）。
   *
   * 契约与 chat() 一致：只接收最新一句（text），thread_id 作为独立参数传入，
   * 历史由 checkpointer 按 thread_id 维护，前端不传全量 messages。
   *
   * thread_id 由客户端生成并传入，服务端直接使用（不做生成/返回）。
   */
  static async streamChat(input: ChatRequest, threadId: string) {
    const agent = await AiService.getAgent()
    const message = new HumanMessage(input.text)

    // streamMode: ["messages"] 产出 AIMessageChunk 逐 token 流
    return agent.stream(
      { messages: [message] },
      {
        streamMode: ["messages"],
        configurable: { thread_id: threadId },
      }
    )
  }

  /**
   * 读取某个会话的历史消息（供侧边栏切换会话时回显）。
   *
   * 从 checkpointer 读最新 checkpoint 的 messages channel，
   * 转成前端可渲染的 { role, content } 数组。
   */
  static async getHistory(threadId: string) {
    // 直接读 checkpointer，绕开 createAgent 里 getState 的 @internal/never 类型问题。
    // getTuple 是 BaseCheckpointSaver 的公开稳定接口，返回最新 checkpoint。
    const checkpointer = await CheckpointerService.getCheckpointer()
    const tuple = await checkpointer.getTuple({ configurable: { thread_id: threadId } })

    // channel_values 是 checkpointer 的泛化存储，值统一标 unknown，这里收窄成真实的消息类型。
    const rawMessages = (tuple?.checkpoint.channel_values.messages as BaseMessage[] | undefined) ?? []

    // LangGraph 消息 → 前端格式：只保留 role + 文本内容
    return rawMessages
      .map((msg): { role: "user" | "assistant"; content: string } | null => {
        const role = msg.type === "human" ? "user" : msg.type === "ai" ? "assistant" : null
        if (!role) return null
        // content 可能是纯字符串，也可能是 ContentBlock 数组（多模态/分段），统一摊平成文本
        const content =
          typeof msg.content === "string"
            ? msg.content
            : msg.content
                .map((part: ContentBlock) => ("text" in part ? part.text : ""))
                .join("")
        return { role, content }
      })
      .filter((m): m is { role: "user" | "assistant"; content: string } => m !== null)
  }

  /**
   * 删除某个会话的对话历史（清 Redis checkpointer 里的 checkpoint）。
   *
   * 只清对话记忆，不碰会话清单（清单条目由 SessionStore.delete 负责）。
   * 供删除会话接口调用，与「清清单」一起完成完整删除。
   */
  static async deleteSession(threadId: string) {
    const checkpointer = await CheckpointerService.getCheckpointer()
    await checkpointer.deleteThread(threadId)
  }

  static async chat(input: ChatRequest, threadId: string) {
    const agent = await AiService.getAgent()

    // 以 thread_id 作为会话隔离键调用 agent：
    // - 相同 thread_id → checkpointer 自动载入历史，续上上下文
    // - 不同 thread_id → 各自独立的记忆
    const result = await agent.invoke(
      { messages: [{ role: "user", content: input.text }] },
      { configurable: { thread_id: threadId } }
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
