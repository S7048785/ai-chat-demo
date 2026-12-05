> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# DeepSeek 会话 ID（threadId）生成方案笔记

> 来源：DeepSeek 开源前端 `chat-demo`。
> 核心问题：会话 ID 该怎么生成，才能既避免 hydration 失败，又符合 React Compiler 规则。

## 一、问题是什么

聊天前端需要一个「会话 ID」来区分不同对话（对应后端的 thread_id）。但生成时机选错会踩两个坑：

1. **hydration 失败**：如果在渲染函数里用 `Date.now()` / `Math.random()` 生成，服务端渲染和客户端水合各执行一次，值不同 → React 报 `Hydration failed`。
2. **React Compiler 报错**：如果为了「避免 hydration」改成在 `useEffect` 里 `setState(生成 id)`，又会触发 `react-hooks/set-state-in-effect`（effect 里同步 setState 会级联渲染）。

## 二、DeepSeek 的解法：不在挂载时生成，在「发送消息时」生成

关键思想：**会话 ID 不是「页面加载时」就有，而是「用户第一次真正发消息时」才生成。**

看 `store.ts` 的 `sendMessage`：

```ts
export const sendMessage = (targetSessionId: string | null) => {
  let sessionId = targetSessionId

  // 关键：当前没有会话（activeId === null）时，才创建新会话
  if (sessionId === null) {
    const session: Session = {
      id: createId(),   // 这时才 crypto.randomUUID()
      title: '',
      ...
    }
    sessionId = session.id
    set({ activeId: session.id })  // 存进 zustand
  }
  ...
}
```

「新建会话」`newChat()` 只是把 `activeId` 设回 `null`，**不提前生成 id**：

```ts
export const newChat = () => {
  set({ activeId: null })  // 等下次发消息再生成
}
```

## 三、为什么这个方案完美避开两个坑

| 坑 | 为什么避开 |
|---|---|
| hydration 失败 | 根本没有「渲染时/挂载时生成 id」这回事。id 生成发生在**用户点击发送**时，那是客户端事件处理器，服务端不参与，不存在「两边值不一致」。 |
| React Compiler 报错 | `createId()` 发生在**事件处理器**里，不是 effect、不是 render。React Compiler 的规则只约束 render/effect，事件处理器里随便做副作用都合法。 |

一句话总结：**把「生成随机 id」这个副作用，从「挂载时（effect）」推迟到「用户交互时（事件处理器）」，两个问题一起消失。**

## 四、状态模型

DeepSeek 用 zustand，状态就一个关键字段：

```ts
activeId: string | null   // null = 还没进入任何会话（欢迎页/新对话）
```

- 初始 `null`；
- 首次发送 → 生成 id，`activeId` 指向它；
- 「新建」→ 设回 `null`；
- 「切换历史会话」→ `activeId` 指向选中的 id。

## 五、复刻到本项目（Next.js + useChat）的映射

| DeepSeek | 本项目（React state + AI SDK useChat） |
|---|---|
| `activeId: string \| null` | `const [threadId, setThreadId] = useState<string \| null>(null)` |
| `sendMessage` 里 `sessionId === null` 时 `createId()` | 在 `onSubmit` 发送前，`if (threadId === null) setThreadId(crypto.randomUUID())` |
| `newChat` 设 `activeId = null` | 「新建」按钮 `setThreadId(null)` + 清空消息 |
| id 通过 URL 路径传给后端 | `DefaultChatTransport` 的 `api: /api/ai/chat-stream/${threadId}` |

关键注意点：**threadId 变化会重建 transport**（因为 transport 闭包捕获了 threadId）。但由于「生成 id」和「发送」在同一个事件里先后发生，需要保证发送时读到的是**最新**的 id——要么把生成逻辑放在 `prepareSendMessagesRequest` 里（发送前那一刻生成），要么用 ref 存 id 避免闭包捕获旧值。

最干净的复刻方式：**在 `prepareSendMessagesRequest` 里判断并生成**，因为它是「真正发请求前」的钩子，和 DeepSeek 的 `sendMessage` 语义一致。
