"""会话清单与 SSE 流式协议测试。

不调真模型：把 AgentFactory.get 换成假 agent，验证「事件编码 → HTTP 响应」这一段。
真实模型链路由人工冒烟（脚本打一次真请求），不放自动化测试里烧 token。

DB 路径重定向到 tmp_path，避免污染仓库根 data/。
"""

import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessageChunk

from app.ai import checkpointer
from app.ai.agent import AgentFactory
from app.core import db
from app.main import app


class FakeAgent:
    """按真实顺序产出：先思考、再正文、最后带用量的空块。"""

    async def astream(self, *_args: Any, **_kwargs: Any) -> AsyncIterator[tuple[Any, dict]]:
        yield (
            AIMessageChunk(content="", additional_kwargs={"reasoning_content": "先想一下"}),
            {"langgraph_node": "model"},
        )
        yield (AIMessageChunk(content="你好"), {"langgraph_node": "model"})
        yield (
            AIMessageChunk(
                content="",
                usage_metadata={"input_tokens": 3, "output_tokens": 2, "total_tokens": 5},
            ),
            {"langgraph_node": "model"},
        )


@pytest.fixture
def client(tmp_path: Any, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(db, "SESSIONS_DB", tmp_path / "sessions.sqlite")
    monkeypatch.setattr(checkpointer, "CHECKPOINTS_DB", tmp_path / "checkpoints.sqlite")
    monkeypatch.setattr(AgentFactory, "get", lambda: FakeAgent())

    # with 语句才会触发 lifespan（建表 + 连 checkpointer）
    with TestClient(app) as test_client:
        yield test_client


def _parse_sse(body: str) -> list[dict]:
    frames = []
    for block in body.split("\n\n"):
        line = block.strip()
        if line.startswith("data: "):
            frames.append(json.loads(line[len("data: ") :]))
    return frames


def test_sessions_start_empty(client: TestClient) -> None:
    res = client.get("/api/ai/sessions")
    assert res.status_code == 200
    assert res.json() == {"sessions": []}


def test_chat_stream_emits_reasoning_then_text_then_done(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-1", json={"text": "你好"})
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")

    events = _parse_sse(res.text)
    assert [e["type"] for e in events] == ["reasoning-delta", "text-delta", "done"]
    assert events[0]["delta"] == "先想一下"
    assert events[1]["delta"] == "你好"
    assert events[2]["usage"]["total_tokens"] == 5


def test_chat_stream_writes_session_title(client: TestClient) -> None:
    """首句作为标题，且纯图片消息兜底成「[图片]」。"""
    client.post("/api/ai/chat-stream/thread-title", json={"text": "  帮我 做 个 菜  "})

    sessions = client.get("/api/ai/sessions").json()["sessions"]
    item = next(s for s in sessions if s["thread_id"] == "thread-title")
    assert item["title"] == "帮我 做 个 菜"


def test_chat_stream_rejects_empty_payload(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-empty", json={"text": "   "})
    assert res.status_code == 422
    assert isinstance(res.json()["detail"], str)


def test_delete_session_removes_it_from_list(client: TestClient) -> None:
    client.post("/api/ai/chat-stream/thread-del", json={"text": "hi"})
    assert client.delete("/api/ai/sessions/thread-del").json() == {"ok": True}
    assert client.get("/api/ai/sessions").json() == {"sessions": []}


def test_batch_delete_requires_ids(client: TestClient) -> None:
    res = client.post("/api/ai/sessions/batch-delete", json={"threadIds": []})
    assert res.status_code == 422


def test_history_is_empty_for_unknown_thread(client: TestClient) -> None:
    res = client.get("/api/ai/sessions/nope/messages")
    assert res.status_code == 200
    assert res.json() == {"messages": []}
