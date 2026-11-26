import { beforeEach, describe, expect, it } from "vitest"
import { useDraftStore } from "./pending-draft-store"

/**
 * 入口页 → 动态页的首条消息传递。
 *
 * 这里锁两件事：
 * 1. files 必须和 text 一起存进 pending（只存 text 会让首条消息丢图）；
 * 2. read-once —— 取走即清空，避免动态页重复挂载时把同一条消息发两次。
 */
describe("pending 首条消息", () => {
  beforeEach(() => {
    useDraftStore.setState({ drafts: {}, pending: null })
  })

  it("带图片 url 存入，消费一次后清空", () => {
    const files = [
      {
        type: "file" as const,
        mediaType: "image/png",
        filename: "a.png",
        url: "https://oss.example.com/2026/11/27/a.png",
      },
    ]

    useDraftStore.getState().setPending({ text: "这是啥", files })

    expect(useDraftStore.getState().consumePending()).toEqual({ text: "这是啥", files })
    expect(useDraftStore.getState().consumePending()).toBeNull()
  })
})
