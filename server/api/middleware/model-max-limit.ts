import { AIMessage, createMiddleware } from "langchain"
import { RemoveMessage, type BaseMessage } from "@langchain/core/messages"
import { z } from "zod"

/** 超限提示语（前端 getHistory 只读 content，这里额外打标记用于去重） */
export const MAX_LIMIT_NOTICE = "已超出最大提问次数."

const NOTICE_FLAG = "maxLimitNotice"

const modelMaxLimitStateSchema = z.object({
  numbers: z.number().default(0)
})

/** 这条消息是不是本 middleware 之前落下的超限提示 */
const isLimitNotice = (m: BaseMessage) =>
  m.type === "ai" && m.additional_kwargs?.[NOTICE_FLAG] === true

export const createModelMaxLimitMiddleware = (maxLimit: number) => createMiddleware({
  name: 'maxLimit',
  stateSchema: modelMaxLimitStateSchema,
  beforeModel: {
    canJumpTo: ['end'],
    hook: (state) => {
      if (state.numbers >= maxLimit) {
        /**
         * messages 是加法式 reducer，每次被拦都 new 一条提示 → 历史里堆满重复文本，
         * 还会随 checkpoint 一路存下去。这里先把之前落下的提示按 id 删掉，
         * 只保留本次这一条，保证历史里始终只有一条。
         *
         * 两个约束：
         * - RemoveMessage 删不存在的 id 会直接抛错，所以 id 必须从当前 state 里现取；
         * - 删除和追加放在同一次更新里，reducer 在同一个 list 内先结算删除再追加。
         */
        const staleNotices = state.messages
          .filter((m): m is BaseMessage & { id: string } => isLimitNotice(m) && Boolean(m.id))
          .map((m) => new RemoveMessage({ id: m.id }))

        return {
          messages: [
            ...staleNotices,
            new AIMessage({
              content: MAX_LIMIT_NOTICE,
              additional_kwargs: { [NOTICE_FLAG]: true },
            }),
          ],
          jumpTo: "end",
        }
      }
      return
    }
  },
  afterModel: state => ({
    numbers: state.numbers + 1
  })
})
