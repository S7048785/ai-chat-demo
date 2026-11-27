/**
 * 调试工具：在流中间插一段「嗅探管道」——每块数据打一行日志，再原样交给下游。
 *
 * 为什么用 TransformStream 而不是 for-await 再重建一条流：
 * - for-await 会把整条流抽干，等于把「边收边发」变成「攒完再发」，流式就废了；
 * - TransformStream 的背压与取消信号都透传，插进去不改变节奏，删掉也不影响业务逻辑。
 *
 * @param label  日志前缀，用来区分是哪一层（原始 LangChain chunk / AI SDK 的 UI chunk）
 * @param format 把一块数据压成一行文字；默认 JSON 截断，避免单条日志刷几十行
 */
export const tapStream = <T>(
  label: string,
  format: (chunk: T) => string = (chunk) => truncateJson(chunk)
): TransformStream<T, T> => {
  // 序号 + 与上一块的间隔：用来判断「卡住」是模型慢还是下游没抽水
  let seq = 0
  let lastAt = Date.now()

  return new TransformStream<T, T>({
    transform(chunk, controller) {
      const now = Date.now()
      seq += 1
      console.log(`[${label}] #${seq} +${now - lastAt}ms ${format(chunk)}`)
      lastAt = now
      // 只记日志，绝不在管道里做业务处理
      controller.enqueue(chunk)
    },
  })
}

/**
 * JSON.stringify 的截断版。
 * AIMessageChunk 会带一堆 lc_kwargs / response_metadata，全打出来一条能刷几十行。
 */
const truncateJson = (value: unknown, max = 300): string => {
  let text: string
  try {
    text = JSON.stringify(value) ?? String(value)
  } catch {
    // 循环引用等极端情况兜底：调试工具不该自己把请求搞崩
    text = String(value)
  }
  return text.length > max ? `${text.slice(0, max)}…` : text
}
