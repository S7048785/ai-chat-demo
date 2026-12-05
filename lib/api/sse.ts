/**
 * SSE 协议解析：把响应体拆成 `data:` 帧。
 *
 * 只做协议（按空行切帧、去掉 `data:` 前缀、处理跨 chunk 的多字节字符），
 * 不懂业务事件类型；业务事件由 chat.ts 的 streamMessage 再 JSON.parse。
 */

import { ApiError } from "./client"

/**
 * 逐条 yield `data:` 后面的负载字符串。
 *
 * 两个容易踩的点：
 * - `decode(..., { stream: true })`：一个汉字的 UTF-8 字节可能被切在两个 chunk 之间；
 * - 收尾要再冲一次 buffer：服务端最后一帧可能没有尾随空行。
 */
export async function* readSseData(res: Response): AsyncGenerator<string> {
  if (!res.body) throw new ApiError(500, "响应没有可读的流")

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      let boundary = buffer.indexOf("\n\n")
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary).trim()
        buffer = buffer.slice(boundary + 2)

        if (frame.startsWith("data:")) {
          const payload = frame.slice("data:".length).trim()
          if (payload) yield payload
        }
        boundary = buffer.indexOf("\n\n")
      }
    }

    const tail = (buffer + decoder.decode()).trim()
    if (tail.startsWith("data:")) {
      const payload = tail.slice("data:".length).trim()
      if (payload) yield payload
    }
  } finally {
    // 提前 break（组件卸载 / 用户中断）时释放连接
    reader.releaseLock()
  }
}
