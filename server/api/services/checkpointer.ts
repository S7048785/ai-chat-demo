import { RedisSaver } from "@langchain/langgraph-checkpoint-redis"

/**
 * Redis Checkpointer 单例：为 LangGraph agent 提供基于 Redis 的会话记忆。
 *
 * 是什么：
 * - checkpointer 是 LangGraph 的「状态快照存档器」，每执行一步就把整个
 *   对话状态（消息历史、中间结果）序列化存起来。
 * - 用 RedisSaver 后，记忆存在 Redis 里，**服务重启不丢**、可跨实例共享。
 *   （对比之前的 MemorySaver 只存进程内存，重启即清零。）
 *
 * 怎么用：
 * - 调用 agent 时带上 config = { configurable: { thread_id } }，
 *   thread_id 相同 = 同一段会话，框架会自动续上历史；不同则各自隔离。
 *
 * 依赖注意：
 * - RedisSaver 需要 Redis 的 RedisJSON + RediSearch 两个模块。
 *   Redis 8.0+ 默认内置；低于 8.0 需用 Redis Stack 或单独装模块。
 *   当前本地 Redis 版本 8.10.2，满足要求。
 *
 * 封装约定：与其他 service 一致，用 abstract class 作静态方法容器。
 */
export abstract class CheckpointerService {
  // 通过 globalThis 缓存，避免 HMR/热重载时重复创建、丢失连接
  private static globalForCheckpointer = globalThis as unknown as {
    __redisSaver?: RedisSaver
    __redisSaverPromise?: Promise<RedisSaver>
  }

  /**
   * 获取 Redis checkpointer 单例（异步：fromUrl 需建连接 + 建索引）。
   *
   * Redis 地址：127.0.0.1:6379，密码 redis111（当前本地容器 requirepass 配置）。
   */
  static async getCheckpointer(): Promise<RedisSaver> {
    const global = CheckpointerService.globalForCheckpointer
    if (!global.__redisSaver) {
      // 并发安全：多个请求同时首次调用时，共享同一个 Promise，避免重复建连接
      if (!global.__redisSaverPromise) {
        global.__redisSaverPromise = RedisSaver.fromUrl(
          "redis://:redis111@127.0.0.1:6379"
        )
      }
      global.__redisSaver = await global.__redisSaverPromise
    }
    return global.__redisSaver
  }
}
