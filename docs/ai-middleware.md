> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# agent middleware

> 两个 middleware 都在 `server/api/ai/middleware/`，由 `agent.ts` 的 `createAgent({ middleware: [...] })` 挂载，
> 顺序是 `[ModelOptions, maxLimit]`。改开关行为或加上限逻辑之前先读。

## 一、`model-options.ts`：按本轮 context 改模型参数

`wrapModelCall` 里用 `model.withConfig({ configurable: { modelKwargs } })`，按 runtime context 覆盖 `enable_search` / `enable_thinking`。

两个坑：

- **`configurableFields: ["modelKwargs"]` 必须声明**在 `initChatModel` 里。不声明时 `_configurableFields` 是空数组，`withConfig` 传进来的值会被 `ConfigurableModel` **静默过滤**，表现为「开关拨了没反应」，不报错。
- **用 `withConfig` 而不是 `bind`**：`bind` 的参数只进 invoke 的 options，而 OpenAI 兼容实现的请求体只取白名单字段 + 实例上的 `this.modelKwargs`，顶层 key 到不了请求体。`withConfig` 还会把值并进 `_defaultConfig` 再实例化，不改模型对象本身，所以并发请求互不串味。

`baseKwargs` 用来带「除开关之外的固定 modelKwargs」，覆盖时一起合并，避免丢参数。

## 二、`model-max-limit.ts`：调用次数上限

`state.numbers` 累计模型调用次数：

- `beforeModel` 里判断 `state.numbers >= maxLimit`，成立就返回 `{ messages: [提示], jumpTo: "end" }`，本轮不请求模型；
- `afterModel` 里 `numbers + 1`。顺序是「先放行、后计数」，所以 `maxLimit = 2` 恰好允许 2 次调用。

三个必须知道的点：

1. **计数存在图 state 里，必须有 checkpointer 才能跨请求累计。** 把 `checkpointer` 从 `createAgent` 拿掉，它每轮从 0 开始、永远不会触发，**而且不报错**。
2. **提示消息不能重复堆进历史。** `messages` 是加法式 reducer，每次被拦都 new 一条会让 history 堆满重复文案（并随 checkpoint 一路存下去）。所以拦截时先用 `RemoveMessage` 按 id 删掉旧提示，再追加新提示，一次更新里完成。
   - `RemoveMessage` 删不存在的 id 会直接 throw，id 只能从当前 `state.messages` 里现取。
3. **认提示靠标记不靠文本。** 提示消息带 `additional_kwargs.maxLimitNotice = true`；用文本比对的话，用户问「已超出最大提问次数是什么意思」、模型原样复述时会被误删。

## 三、测试

`server/api/ai/middleware/model-max-limit.test.ts`：用 `CountingChatModel extends BaseChatModel` 统计 `_generate` 调用次数，`createAgent` 挂 `MemorySaver` 跑真 agent 图，不联网。

断言的是「模型有没有被真正调用」，而不是返回值——这个 middleware 的语义就是拦在模型前面。

跑法：

```bash
pnpm exec vitest run server/api/ai/middleware/model-max-limit.test.ts
```

注意 `*.test.ts` 被 `.gitignore` 排除，不进版本库；文件头要写 `// @vitest-environment node`。
