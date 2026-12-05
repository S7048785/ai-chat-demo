> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# 会话记忆（checkpointer）

> 改会话记忆、HMR 丢历史、或 SQLITE_BUSY 相关问题时读。代码在 `server/api/ai/checkpointer.ts`。

## 一、用的是 `SqliteSaver`

- `@langchain/langgraph-checkpoint-sqlite`，数据落 `data/checkpoints.sqlite`，**服务重启不丢**。
- `MemorySaver` 是进程内存版，换回去历史就随重启清零。
- 调用 agent 时带 `config = { configurable: { thread_id } }`，框架自动续上同 thread 的历史。

## 二、必须分文件

`data/checkpoints.sqlite` 与 `data/sessions.sqlite`（会话清单，见 `server/api/services/session-store.ts`）**必须分开**。

原因：`SqliteSaver` 内部会自己 new 一个 better-sqlite3 `Database` 连接并建 `checkpoints` / `writes` 表；与 `SessionStore` 共用一个文件，就是两个独立连接并发写同一文件 → `SQLITE_BUSY`，且 schema 边界混乱。

两个文件都在 `.gitignore` 的 `/data/` 下，不提交。

## 三、单例必须用 `globalThis` 缓存

`CheckpointerService` 是 `abstract class` + `static` 方法容器，单例存在 `globalThis.__sqliteSaver` 上。

**不要每次请求 new 一个**：Next.js 开发态 HMR 会反复重新执行模块，不缓存在 `globalThis` 上就会重复建连接、把旧连接丢掉。

`fromConnString` 是同步方法（内部自己 `new Database`），所以不需要 Promise 去重。

## 四、thread_id 是隔离键

相同 = 续历史，不同 = 各自独立。前端生成、服务端直接用，不做生成/返回（见 `docs/ai-chat-contract.md`）。

## 五、删会话要清两层

- `SessionStore.delete` 清会话清单；
- `AiService.deleteSession` / `deleteSessions` 清 checkpoint。

批量删除刻意串行 `await`、不用 `Promise.all`：同一个 SQLite 文件并发写容易撞 `SQLITE_BUSY`，而会话数量是人点出来的，串行开销可忽略。

## 六、它还是调用上限的前提

`model-max-limit` middleware 的计数存在图 state 里，**只有 checkpointer 才能跨请求累计**。把 checkpointer 拿掉，上限永远不触发且不报错。详见 `docs/ai-middleware.md`。
