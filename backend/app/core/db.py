"""SQLite 访问入口。

两个库分开存，沿用旧实现的分库策略（避免两个独立连接并发写同一文件触发 SQLITE_BUSY）：

- `data/sessions.sqlite`：会话清单（thread_id / title / updated_at），本模块负责。
- `data/checkpoints.sqlite`：LangGraph 对话快照，由 app/ai/checkpointer.py 负责。

两个文件都被 `.gitignore` 的 `/data/` 忽略，不提交。
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager

from app.core.config import ROOT_DIR

DATA_DIR = ROOT_DIR / "data"
SESSIONS_DB = DATA_DIR / "sessions.sqlite"


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """每次操作开一个短连接。

    为什么不用长连接：sqlite3 的连接不能跨线程共享，而 FastAPI 的同步函数
    会跑在线程池里，共享连接要么加锁要么冒 `SQLITE_MISUSE` 的风险。
    本地文件开连接是毫秒级，短连接最省心；并发写由 SQLite 自己的文件锁串行化。
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(SESSIONS_DB)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """建表。在应用启动时调一次，幂等。"""
    with connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
              thread_id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """
        )
