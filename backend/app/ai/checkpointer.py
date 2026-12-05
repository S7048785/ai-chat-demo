"""SQLite Checkpointer：LangGraph 的会话记忆存档器。

是什么：每执行一步就把整个对话状态（消息历史、中间结果）序列化存一份。
用 AsyncSqliteSaver 后记忆落在 `data/checkpoints.sqlite`，**服务重启不丢**。

怎么用：调 agent 时传 `config = {"configurable": {"thread_id": tid}}`，
同一 thread_id 自动续上历史，不同 thread_id 各自隔离。

为什么用 Async 版：FastAPI 是异步的，agent.astream 是异步迭代器；
同步的 SqliteSaver 会阻塞事件循环。代价是连接要用 aiosqlite。

为什么和 sessions.sqlite 分开：两个独立连接并发写同一文件会 SQLITE_BUSY，
且 schema 边界混乱（一边是业务表，一边是 LangGraph 的 checkpoints/writes 表）。
"""

from pathlib import Path

import aiosqlite
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from app.core.config import ROOT_DIR

CHECKPOINTS_DB = ROOT_DIR / "data" / "checkpoints.sqlite"


class CheckpointerService:
    """连接与 saver 的单例。生命周期由 FastAPI lifespan 驱动。"""

    _conn: aiosqlite.Connection | None = None
    _saver: AsyncSqliteSaver | None = None

    @classmethod
    async def startup(cls) -> None:
        """建连接 + 建表。重复调用无副作用（幂等）。"""
        if cls._saver is not None:
            return

        Path(CHECKPOINTS_DB).parent.mkdir(parents=True, exist_ok=True)
        cls._conn = await aiosqlite.connect(CHECKPOINTS_DB)
        cls._saver = AsyncSqliteSaver(cls._conn)
        # setup() 创建 checkpoints / writes 表；必须显式调用，否则首轮写入报 no such table
        await cls._saver.setup()

    @classmethod
    def get(cls) -> AsyncSqliteSaver:
        """取 saver。未初始化时直接报错，而不是懒初始化——懒初始化会绕过
        lifespan 的生命周期，关闭时漏关连接，且并发首请求可能各建一个连接。"""
        if cls._saver is None:
            raise RuntimeError(
                "Checkpointer 未初始化：应在 lifespan 里 await CheckpointerService.startup()"
            )
        return cls._saver

    @classmethod
    async def shutdown(cls) -> None:
        if cls._conn is not None:
            await cls._conn.close()
        cls._conn = None
        cls._saver = None
