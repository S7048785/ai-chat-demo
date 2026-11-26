import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatWorkspace } from "./chat-workspace"
import { useDraftStore } from "./pending-draft-store"

/**
 * 走真实 useChat / DefaultChatTransport / ChatInput，只把网络换成假响应。
 * 覆盖两条发送路径：入口页首条消息（pending）与会话内发送（ChatInput）。
 */

const sseBody =
  [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", delta: "OK", id: "t1" },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n"

vi.mock("./message-list", () => ({
  MessageList: ({ messages }: { messages: Array<{ id: string; role: string }> }) => (
    <div>
      {messages.map((m) => (
        <div key={m.id} data-testid="msg" data-role={m.role}>
          {m.role}
        </div>
      ))}
    </div>
  ),
}))

const userBubbles = () =>
  screen.queryAllByTestId("msg").filter((el) => el.getAttribute("data-role") === "user")

const imageFile = {
  type: "file" as const,
  mediaType: "image/png",
  filename: "a.png",
  url: "https://oss.example.com/2026/11/27/a.png",
}

let fetchMock: ReturnType<typeof vi.fn>

describe("ChatWorkspace 发送带图消息", () => {
  beforeEach(() => {
    useDraftStore.setState({ drafts: {}, pending: null })
    URL.createObjectURL = vi.fn(() => "blob:preview")
    URL.revokeObjectURL = vi.fn()
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/api/oss/upload")) {
        return new Response(
          JSON.stringify({ url: "https://oss.example.com/2026/11/27/a.png", key: "k" }),
          { status: 200 }
        )
      }
      if (url.includes("/api/ai/sessions")) {
        return new Response(JSON.stringify({ sessions: [], messages: [] }), { status: 200 })
      }
      return new Response(sseBody, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  const chatStreamCalls = () =>
    fetchMock.mock.calls.filter(([u]) => String(u).includes("chat-stream"))

  it("入口页带图首条消息会发 chat-stream，只发一次，且带图片 url", async () => {
    useDraftStore.getState().setPending({ text: "这是啥", files: [imageFile] })

    render(<ChatWorkspace threadId="t1" />)

    await waitFor(() => expect(chatStreamCalls().length).toBeGreaterThan(0))
    expect(chatStreamCalls()).toHaveLength(1)

    const [, init] = chatStreamCalls()[0] as [RequestInfo | URL, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ parts: Array<{ type: string; url?: string }> }>
    }
    const parts = body.messages[0]?.parts ?? []
    expect(parts.some((p) => p.type === "file" && p.url?.startsWith("https://"))).toBe(true)

    await waitFor(() => expect(userBubbles()).toHaveLength(1))
  })

  it("待发送消息是旧结构（纯字符串）时也不会静默失败", async () => {
    // 模拟 HMR 混合态：旧版本 store 里 pending 是 string
    useDraftStore.setState({ pending: "这是啥" as never })

    render(<ChatWorkspace threadId="t3" />)

    await waitFor(() => expect(chatStreamCalls()).toHaveLength(1))
  })

  it("入口页纯文本首条消息也能发出", async () => {
    useDraftStore.getState().setPending({ text: "你好", files: [] })

    render(<ChatWorkspace threadId="t4" />)

    await waitFor(() => expect(chatStreamCalls()).toHaveLength(1))
  })

  it("会话内发送带图消息只出现一个 user 消息", async () => {
    const { container } = render(<ChatWorkspace threadId="t2" />)

    // 非首条：挂载时会拉一次历史（返回空）
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, {
      target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
    })
    await waitFor(() => expect(screen.getByAltText("a.png")).toBeTruthy())

    fireEvent.change(screen.getByLabelText("消息"), { target: { value: "这是啥" } })

    const submit = screen.getByRole("button", { name: "发送" }) as HTMLButtonElement
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)

    await waitFor(() => expect(screen.queryAllByTestId("msg").length).toBeGreaterThanOrEqual(2))

    expect(userBubbles()).toHaveLength(1)
  })
})
