import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite"

/**
 * SQLite Checkpointer 单例：为 LangGraph agent 提供基于 SQLite 的会话记忆。
 *
 * 是什么：
 * - checkpointer 是 LangGraph 的「状态快照存档器」，每执行一步就把整个
 *   对话状态（消息历史、中间结果）序列化存起来。
 * - 用 SqliteSaver 后，记忆存在本地 SQLite 文件里，**服务重启不丢**。
 *
 * 怎么用：
 * - 调用 agent 时带上 config = { configurable: { thread_id } }，
 *   thread_id 相同 = 同一段会话，框架会自动续上历史；不同则各自隔离。
 *
 * 存储位置：
 * - 数据文件放 data/checkpoints.sqlite（与 data/sessions.sqlite 分开）。
 * - 为什么分开：SqliteSaver 内部会自己 new 一个 better-sqlite3 Database 连接
 *   并建 checkpoints/writes 表；若与 SessionStore 的 sessions 表共用同一文件，
 *   会出现两个独立连接并发写同一文件（SQLITE_BUSY 锁冲突）且 schema 边界混乱。
 *   两者都已被 .gitignore 的 /data/ 忽略，不提交。
 *
 * 封装约定：与其他 service 一致，用 abstract class 作静态方法容器。
 */
export abstract class CheckpointerService {
  // 通过 globalThis 缓存，避免 HMR/热重载时重复创建、丢失连接。
  // fromConnString 是同步方法（内部自己 new Database），无需 Promise 去重。
  private static globalForCheckpointer = globalThis as unknown as {
    __sqliteSaver?: SqliteSaver
  }

  /**
   * 获取 SQLite checkpointer 单例（同步：fromConnString 直接建连接 + 建表）。
   */
  static getCheckpointer(): SqliteSaver {
    const global = CheckpointerService.globalForCheckpointer
    if (!global.__sqliteSaver) {
      global.__sqliteSaver = SqliteSaver.fromConnString("data/checkpoints.sqlite")
    }
    return global.__sqliteSaver
  }
}
