/**
 * SSE 帧读取：把 `fetch` 的响应体拆成一条条 `data:` 的内容。
 *
 * 只做协议层最基础的一件事 —— 按空行切块、取出 `data:` 行。
 * **不解释内容**：帧含义由 `stream-chat.ts` 决定，这样换协议不用重写读流逻辑。
 *
 * 服务端固定输出 `data: {...}\n\n`（见 `backend/app/ai/stream.py`）；这里顺手兼容
 * `\r\n`，免得以后换代理或网关时多出一堆不可见的回车。
 */

/** 逐条产出 `data:` 的内容（多行 data 会按 SSE 规范用 \n 拼起来） */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      // stream: true 保证多字节字符（中文）在分块边界上不被截断
      buffer += decoder.decode(value, { stream: true })

      let boundary = buffer.indexOf("\n\n")
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const payload = dataOf(block)
        if (payload !== null) yield payload
        boundary = buffer.indexOf("\n\n")
      }
    }
  } finally {
    // 调用方提前 break（收到终态帧）时，把底层连接释放掉
    await reader.cancel().catch(() => undefined)
  }
}

/** 一个事件块里所有 `data:` 行拼成的字符串；没有 data 行返回 null（注释块 / 心跳） */
function dataOf(block: string): string | null {
  const lines: string[] = []
  for (const raw of block.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (!line.startsWith("data:")) continue
    // SSE 规定冒号后可以有一个空格，去掉它但不吃掉内容本身的前导空格
    const value = line.slice("data:".length)
    lines.push(value.startsWith(" ") ? value.slice(1) : value)
  }
  return lines.length > 0 ? lines.join("\n") : null
}
