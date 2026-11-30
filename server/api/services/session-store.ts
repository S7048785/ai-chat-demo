import Database from "better-sqlite3"
import { mkdirSync } from "node:fs"

/**
 * 会话清单存储层：用 better-sqlite3 存「有哪些会话」的元数据。
 *
 * 与 SQLite checkpointer 的分工：
 * - SQLite checkpointer（CheckpointerService）：存对话历史快照（LangGraph 按 thread_id 存 checkpoint）。
 * - 这里（SQLite sessions 表）：存会话清单（thread_id + 标题 + 更新时间），
 *   用于侧边栏「历史会话列表」的展示与排序。
 *
 * 两个 SQLite 文件分开存放（data/sessions.sqlite 与 data/checkpoints.sqlite），
 * 避免两个独立连接并发写同一文件导致 SQLITE_BUSY 锁冲突。
 *
 * 为什么用 better-sqlite3 而不是 bun:sqlite：
 * - Next.js 服务端跑在 Node runtime（Turbopack 编译后用 Node 执行），
 *   bun:sqlite 只在 bun runtime 可用，Node 里会报 Cannot find module。
 * - better-sqlite3 是纯 Node 原生库，Next.js 服务端可直接用。
 *
 * 封装约定：与其他 service 一致，用 abstract class 作静态方法容器。
 */

export interface SessionListItem {
  thread_id: string
  title: string
  updated_at: number
}

export abstract class SessionStore {
  private static globalForDb = globalThis as unknown as {
    __sessionDb?: Database.Database
  }

  private static getDb(): Database.Database {
    const global = SessionStore.globalForDb
    if (!global.__sessionDb) {
      // 数据文件放项目根 data/ 目录
      mkdirSync("data", { recursive: true })
      const db = new Database("data/sessions.sqlite")
      db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
          thread_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)
      global.__sessionDb = db
    }
    return global.__sessionDb
  }

  /**
   * 新增或更新一个会话（thread_id 唯一）。
   * 标题为空时保留已有标题；已存在的会话会刷新 updated_at。
   */
  static upsert(threadId: string, title: string) {
    const db = SessionStore.getDb()
    const now = Date.now()
    db.prepare(
      `
      INSERT INTO sessions (thread_id, title, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(thread_id) DO UPDATE SET
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE sessions.title END,
        updated_at = excluded.updated_at
      `
    ).run(threadId, title, now)
  }

  /** 列出所有会话，按更新时间倒序（最新的在前） */
  static list(): SessionListItem[] {
    const db = SessionStore.getDb()
    return db
      .prepare(
        "SELECT thread_id, title, updated_at FROM sessions ORDER BY updated_at DESC"
      )
      .all() as SessionListItem[]
  }

  /** 判断某个 thread_id 是否已存在于会话清单（用于区分新会话/续用会话） */
  static has(threadId: string): boolean {
    const db = SessionStore.getDb()
    const row = db
      .prepare("SELECT 1 FROM sessions WHERE thread_id = ?")
      .get(threadId)
    return row !== undefined
  }

  /** 从会话清单删除一个会话（只删清单条目，不碰 checkpointer 里的对话历史） */
  static delete(threadId: string) {
    const db = SessionStore.getDb()
    db.prepare("DELETE FROM sessions WHERE thread_id = ?").run(threadId)
  }

  /**
   * 批量删除会话清单条目（批量管理用）。
   * 用一条 IN 语句搞定，避免 N 次 prepare/execute；空数组直接返回。
   */
  static deleteMany(threadIds: string[]) {
    if (threadIds.length === 0) return
    const db = SessionStore.getDb()
    const placeholders = threadIds.map(() => "?").join(", ")
    db.prepare(`DELETE FROM sessions WHERE thread_id IN (${placeholders})`).run(...threadIds)
  }
}
