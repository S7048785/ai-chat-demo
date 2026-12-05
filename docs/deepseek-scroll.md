> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# DeepSeek 聊天滚动方案笔记

> 来源：DeepSeek 开源前端 `chat-demo`（`src/components/messages/MessageList.tsx`）。
> 目标：聊天时新消息自动滚到底部，但**用户翻历史时不强行拉回底部**。
> 核心思想：用一个「是否跟随底部」的开关状态（sticky），配合「内容高度变化」和「用户滚动方向」两个信号，决定要不要自动滚底。

## 一、先理解问题

聊天界面有个经典矛盾：

- 用户想「自动滚到底部」——不然新消息进来还得手动往下拉；
- 但用户「翻看历史」时，又不想被新消息突然拽回底部。

纯 CSS 的 `overflow-anchor` 技巧解决不了这个矛盾（它要么一直跟底，要么不好判断用户意图）。DeepSeek 用 JS 精确解决了它。

## 二、核心：一个开关 + 两个信号

整套方案就三样东西：

| 概念 | 作用 |
|---|---|
| `stickyRef`（开关） | 记录「现在该不该跟随底部」。`true` = 在底部、要跟随；`false` = 用户翻上去了、别打扰 |
| `ResizeObserver`（信号 1） | 内容高度变化时（新消息插入 / 流式 token 增长）触发一次「考虑滚底」 |
| `scroll` 事件（信号 2） | 用户滚动时判断方向，更新开关 |

> **一个关键点：滚动相关的副作用全部用 `useLayoutEffect`，不是 `useEffect`。**
> 原因见下文「为什么必须用 useLayoutEffect」。

## 三、逐段拆解

### 1. 开关状态（初始为「跟随」）

```ts
const stickyRef = useRef(true)      // 默认在底部，跟随
const scrollTopRef = useRef(0)      // 上一次的 scrollTop，用来判断滚动方向
```

### 2. 滚到底部的动作（带开关判断）

```ts
const scrollToBottom = () => {
  const el = scrollRef.current
  if (el && stickyRef.current) {        // 关键：只有「跟随中」才真正滚底
    el.scrollTop = el.scrollHeight
    scrollTopRef.current = el.scrollTop
  }
}
```

注意 `if (stickyRef.current)`：这个判断就是「用户翻历史时不打扰」的实现——开关是 `false` 时，即使调用滚底也不滚。

### 3. 信号 1：内容变高就「考虑滚底」

```ts
useLayoutEffect(() => {
  const observer = new ResizeObserver(scrollToBottom)
  observer.observe(content)   // 观察消息内容层
  observer.observe(scroll)    // 观察滚动容器本身
  return () => observer.disconnect()
}, [scrollToBottom])
```

`ResizeObserver` 在**内容尺寸变化**时回调。新消息插入、流式回答逐字增长、图片加载撑高，都会触发 `scrollToBottom`。但最终滚不滚，由第 2 步的 `stickyRef` 开关决定。

### 4. 信号 2：判断用户滚动方向，更新开关（核心）

```ts
useLayoutEffect(() => {
  const onScroll = () => {
    const nearBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight < 40   // 距底部 < 40px 视为「在底部」

    if (nearBottom) {
      stickyRef.current = true          // 滑回底部 → 恢复跟随
    } else if (el.scrollTop < scrollTopRef.current) {
      stickyRef.current = false         // 向上滚 → 停止跟随
    }
    scrollTopRef.current = el.scrollTop
  }
  el.addEventListener('scroll', onScroll, { passive: true })
  return () => el.removeEventListener('scroll', onScroll)
}, [])
```

逐行解释：

- `scrollHeight - scrollTop - clientHeight` 是「距离底部还有多少像素」。小于阈值（40px）就认为「在底部」。
- **在底部 → 开关设 true**：用户滑回底部后，重新开启自动跟随。
- **向上滚 → 开关设 false**：`el.scrollTop < scrollTopRef.current` 表示 scrollTop 变小了，即用户在往上翻。这时关闭跟随，之后的自动滚底全部失效。
- 最后把本次 `scrollTop` 记下来，供下一次比较方向。

### 关键细节：为什么用「比较 scrollTop」而不是「判断滚轮方向」

用 `el.scrollTop < scrollTopRef.current` 判断「向上滚」，而不是监听 `wheel` 事件，是因为：

- 内容本身变高（比如流式 token 增长）也可能让 `scrollTop` 变化，但那不是「用户主动上滑」；
- 只有「scrollTop 变**小**」才代表视口在往上移动，这才是用户翻历史。

## 四（补充）：为什么必须用 useLayoutEffect 而不是 useEffect

DeepSeek 源码里，滚动相关的副作用（挂 ResizeObserver、挂 scroll 监听）**全部用 `useLayoutEffect`**，唯一一个 `useEffect` 干的是「关闭搜索面板」，跟滚动无关。

两者的时序区别：

- `useEffect`：浏览器**绘制之后**才执行。
- `useLayoutEffect`：浏览器**绘制之前**执行。

对滚动的影响：

```
用 useEffect（错）：
  新消息插入 → 浏览器先画一帧「视口还在旧位置」→ useEffect 才把 scrollTop 调到底
  → 用户会看到一瞬间的闪烁/跳动

用 useLayoutEffect（对）：
  新消息插入 → 绘制这一帧之前就调好 scrollTop
  → 用户看到的直接就是「已滚到底部」的最终画面，无闪烁
```

一句话：**凡是会影响「这一帧画面」的 DOM 调整（滚动位置就是典型），都要放在 `useLayoutEffect` 里，抢在浏览器绘制前完成。**

> 注意：`useLayoutEffect` 在服务端渲染（SSR）时会告警，所以这类组件必须是客户端组件（`"use client"`）。聊天页本身就是客户端组件，没有这个问题。

## 五、完整时序（一张图看懂）

```
用户发送消息
   │
   ▼
新消息插入 → 内容变高 → ResizeObserver 触发 scrollToBottom
   │                        │
   │                  stickyRef = true？──否──► 不动（用户正在翻历史）
   │                        │是
   │                        ▼
   │                  滚到底部
   │
用户上滑翻历史
   │
   ▼
scroll 事件 → scrollTop 变小 → stickyRef = false（停止跟随）
   │
用户滑回底部
   │
   ▼
scroll 事件 → 距底 < 40px → stickyRef = true（恢复跟随）
```

## 六、移植到你项目的改动点

你的 `/chat` 页是单列布局，移植时做了两处简化：

1. **去掉了官方「移动端/桌面端双层滚动容器」的切换**（`.container` vs `.scroll` 用 `isMobile` 切换谁滚动）。你的 demo 不需要，直接单层 `overflow-y-auto`。
2. **消息列表拆成两层**：外层是滚动容器（`ref=scrollRef`），内层是内容层（`ref=contentRef`），分别给 `ResizeObserver` 观察。

## 七、三个可调参数

| 参数 | 默认值 | 含义 |
|---|---|---|
| `STICKY_THRESHOLD` | `40` | 距底部多少像素内算「在底部」。越大越容易保持跟随 |
| 观察对象 | `content` + `scroll` | 观察内容层（消息增长）和容器（窗口尺寸变化） |
| `passive: true` | — | scroll 监听用 passive，避免阻塞滚动性能 |
