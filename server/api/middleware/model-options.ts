import { createMiddleware } from "langchain"
import { z } from "zod"

/**
 * 按 runtime context 动态改模型请求参数的 agent middleware。
 *
 * 目前管两个开关，都是 `modelKwargs` 里的字段：
 * - `enable_thinking` 深度思考
 * - `enable_search`   联网搜索
 *
 * 为什么用 withConfig 覆盖 modelKwargs，而不是换一份模型实例、也不是 bind：
 * - 这两个参数是 `initChatModel` 的构造参数，落在 `modelKwargs` 里；
 * - `model.bind({...})` 的参数只会变成 invoke 的 options，而 OpenAI 兼容实现的
 *   请求体只取白名单字段和实例上的 `this.modelKwargs`，顶层 key 到不了请求体；
 * - `withConfig({ configurable })` 会把这次的值并进 `_defaultConfig` 再实例化，
 *   且不改动模型对象本身，所以并发请求互不串味。
 *
 * 前提是 `initChatModel` 声明了 `configurableFields: ["modelKwargs"]`，
 * 否则 `_configurableFields` 为空数组，configurable 里的参数会被静默过滤掉。
 */

/**
 * context 契约。context 是 per-invocation 的只读元数据，不落 state、不进 checkpoint。
 * 字段不留 default/optional，由 TS 强制调用方必须传。
 */
export const modelOptionsContextSchema = z.object({
  thinking: z.boolean(),
  search: z.boolean(),
})

export type ModelOptionsContext = z.infer<typeof modelOptionsContextSchema>

/**
 * `AgentLanguageModelLike` 是宽类型（RunnableInterface），没声明 withConfig；
 * 而 createAgent 的 model 是 ConfigurableModel，一定有这个方法。用窄类型表达这一点。
 */
type ConfigurableModelLike = {
  withConfig: (config: { configurable: Record<string, unknown> }) => unknown
}

export interface ModelOptionsMiddlewareOptions {
  /** 除两个开关外的固定 modelKwargs，覆盖时一起带上，避免丢其他透传参数 */
  baseKwargs?: Record<string, unknown>
}

export const createModelOptionsMiddleware = ({
  baseKwargs = {},
}: ModelOptionsMiddlewareOptions = {}) =>
  createMiddleware({
    name: "ModelOptions",
    contextSchema: modelOptionsContextSchema,
    wrapModelCall: (request, handler) => {
      const { thinking, search } = request.runtime.context

      const model = (request.model as unknown as ConfigurableModelLike).withConfig({
        configurable: {
          modelKwargs: {
            ...baseKwargs,
            enable_search: search,
            enable_thinking: thinking,
          },
        },
      })

      return handler({ ...request, model: model as typeof request.model })
    },
  })
