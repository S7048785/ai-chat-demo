import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatInput } from "./chat-input"
import { useDraftStore } from "./pending-draft-store"

/**
 * 输入框图片上传 → 发送的契约测试。
 *
 * 重点：发送时交出去的是 OSS 公网 url（FileUIPart），不是 File / base64。
 * 这条链路一旦断（比如 images 里的 url 没写回、或误传 FileList），
 * 后端收到的 messages 里就只有 text part，图片静默丢失。
 */
describe("ChatInput 图片上传", () => {
  beforeEach(() => {
    useDraftStore.setState({ drafts: {}, pending: null })
    // jsdom 不实现 object URL
    URL.createObjectURL = vi.fn(() => "blob:preview")
    URL.revokeObjectURL = vi.fn()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ url: "https://oss.example.com/2026/11/27/a.png", key: "2026/11/27/a.png" }),
          { status: 200 }
        )
      )
    )
  })

  it("提交时把上传得到的 OSS url 装进 FileUIPart", async () => {
    const onSubmit = vi.fn()
    const { container } = render(<ChatInput disabled={false} draftKey="t1" onSubmit={onSubmit} />)

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, {
      target: { files: [new File(["fake"], "a.png", { type: "image/png" })] },
    })

    // 缩略图出现 = 本地回显生效
    await waitFor(() => expect(screen.getByAltText("a.png")).toBeTruthy())

    fireEvent.change(screen.getByLabelText("消息"), { target: { value: "这是啥" } })

    const submit = screen.getByRole("button", { name: "发送" }) as HTMLButtonElement
    // 上传完成前按钮是禁用的，等它放开
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))

    const [text, files] = onSubmit.mock.calls[0] as [string, unknown[]]
    expect(text).toBe("这是啥")
    expect(files).toEqual([
      {
        type: "file",
        mediaType: "image/png",
        filename: "a.png",
        url: "https://oss.example.com/2026/11/27/a.png",
      },
    ])
  })
})
