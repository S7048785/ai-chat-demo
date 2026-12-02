import { AgentFactory } from "@/server/api/ai/agent"
import { CheckpointerService } from "@/server/api/ai/checkpointer"
import type { ChatRequest, ChatStreamRequest } from "@/server/api/schemas/ai"
import { toBaseMessages } from "@ai-sdk/langchain"
import { type BaseMessage, type ContentBlock } from "@langchain/core/messages"
import type { UIMessage } from "ai"

/**
 * AI 业务层：真正调用模型服务的逻辑。
 *
 * 设计约定：
 * - 纯业务，不 import Hono 的 Context，只依赖 schema 推导出的类型。
 * - 用 abstract class 作「静态方法容器」：abstract 表示禁止实例化，
 *   所有方法都是 static，单例用 static 私有字段承载。
 */
export abstract class AiService {
  // agent 的组装（模型 / middleware / checkpointer）在 server/api/ai/agent.ts，
  // 这里只做转发，业务方法里的 getAgent() 写法保持不变。
  private static getAgent() {
    return AgentFactory.getAgent()
  }


  /**
   * 流式对话：接收 AI SDK 协议的 UIMessage（前端只放最后一条 user 消息），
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
   */
  static async deleteSession(threadId: string) {
    const checkpointer = CheckpointerService.getCheckpointer()
    await checkpointer.deleteThread(threadId)
  }

  /**
   * 批量删除多个会话的对话历史（批量管理用）。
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