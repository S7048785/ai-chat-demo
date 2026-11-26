import { toBaseMessages } from "@ai-sdk/langchain"
import { describe, expect, it } from "vitest"

/**
 * 图片消息契约：OSS 公网 url 必须原样进 LangChain 消息，不能被转成 base64。
 *
 * 背景（完整链路）：
 * 1. 输入框选图 → POST /api/oss/upload → 拿到 https url；
 * 2. 发送时以 FileUIPart { type:"file", mediaType, url } 传给 sendMessage。
 *    AI SDK 只有收到 FileList 才 readAsDataURL 转 base64，
 *    收到 FileUIPart[] 会原样使用 url（见 ai/dist/index.js 里 sendMessage 的分流）。
 * 3. 后端 toBaseMessages 把 image/ 开头的 file part 转成 { type: "image", url }。
 *
 * 这个测试锁第 3 步：产出必须是 url 形态，而不是 { data, mimeType }（base64 形态）。
 * 若哪天有人把前端改回传 File / 或把 file part 写成 data URL，这里会先炸。
 */
describe("图片消息转换", () => {
  it("把 OSS 公网 url 转成 image block，而不是 base64", async () => {
    const [message] = await toBaseMessages([
      {
        id: "m1",
        role: "user",
        parts: [
          { type: "text", text: "这张图里是什么" },
          {
            type: "file",
            mediaType: "image/png",
            filename: "a.png",
            url: "https://cdn.example.com/a.png",
          },
        ],
      },
    ])

    expect(message.type).toBe("human")
    expect(message.content).toEqual([
      { type: "text", text: "这张图里是什么" },
      { type: "image", url: "https://cdn.example.com/a.png" },
    ])
  })
})
