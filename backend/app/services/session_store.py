"""会话清单存储：只存「有哪些会话」的元数据，不存对话内容。

与 checkpointer 的分工：
- 这里（sessions 表）：thread_id + 标题 + 更新时间，给侧边栏排序展示用。
- checkpointer（data/checkpoints.sqlite）：真正的对话快照，按 thread_id 隔离。

两个文件分开，原因见 app/core/db.py。
"""

import time

from app.api.schemas.chat import SessionItem
from app.core.db import connect


class SessionStore:
    """静态方法容器：无需实例化，也没有跨请求状态。"""

    @staticmethod
    def upsert(thread_id: str, title: str = "") -> None:
        """新增或更新会话。

        标题为空时保留已有标题（已存在的会话刷新 updated_at 用），
        已存在时更新 updated_at —— 侧边栏按它倒序。
        """
        now = int(time.time() * 1000)
        with connect() as conn:
            conn.execute(
                """
                INSERT INTO sessions (thread_id, title, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(thread_id) DO UPDATE SET
                  title = CASE
                    WHEN excluded.title != '' THEN excluded.title
                    ELSE sessions.title
                  END,
                  updated_at = excluded.updated_at
                """,
                (thread_id, title, now),
            )

    @staticmethod
    def list_all() -> list[SessionItem]:
        """按更新时间倒序（最新的在前）。"""
        with connect() as conn:
            rows = conn.execute(
                "SELECT thread_id, title, updated_at FROM sessions ORDER BY updated_at DESC"
            ).fetchall()
        return [
            SessionItem(
                thread_id=row["thread_id"],
                title=row["title"],
                updated_at=row["updated_at"],
            )
            for row in rows
        ]

    @staticmethod
    def has(thread_id: str) -> bool:
        with connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM sessions WHERE thread_id = ?", (thread_id,)
            ).fetchone()
        return row is not None

    @staticmethod
    def delete(thread_id: str) -> None:
        with connect() as conn:
            conn.execute("DELETE FROM sessions WHERE thread_id = ?", (thread_id,))

    @staticmethod
    def delete_many(thread_ids: list[str]) -> None:
        """一条 IN 语句删完，避免 N 次 prepare/execute。"""
        if not thread_ids:
            return
        placeholders = ", ".join("?" for _ in thread_ids)
        with connect() as conn:
            conn.execute(f"DELETE FROM sessions WHERE thread_id IN ({placeholders})", thread_ids)
