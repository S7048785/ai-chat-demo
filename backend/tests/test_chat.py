"""会话清单与 AI SDK UI Message Stream 协议的测试。

不调真模型：把 AgentFactory.get 换成假 agent，验证「语义事件 → 协议帧」这一段。
真实模型链路由人工冒烟（打一次真请求），不放自动化测试里烧 token。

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

STREAM_HEADER = "x-vercel-ai-ui-message-stream"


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


def user_messages(text: str = "你好", images: list[str] | None = None) -> dict:
    """构造 useChat 风格的最小请求体：只带最后一条 user 消息。"""
    parts: list[dict] = []
    if text:
        parts.append({"type": "text", "text": text})
    for url in images or []:
        parts.append({"type": "file", "mediaType": "image/png", "filename": "a.png", "url": url})
    return {"messages": [{"id": "u1", "role": "user", "parts": parts}]}


def parse_frames(body: str) -> list[dict]:
    frames = []
    for block in body.split("\n\n"):
        line = block.strip()
        if not line.startswith("data:"):
            continue
        payload = line[len("data:") :].strip()
        if payload and payload != "[DONE]":
            frames.append(json.loads(payload))
    return frames


def test_sessions_start_empty(client: TestClient) -> None:
    res = client.get("/api/ai/sessions")
    assert res.status_code == 200
    assert res.json() == {"sessions": []}


def test_stream_uses_ai_sdk_protocol(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-1", json=user_messages())

    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    # useChat 只认带这个头的响应
    assert res.headers[STREAM_HEADER] == "v1"

    frames = parse_frames(res.text)
    assert [f["type"] for f in frames] == [
        "start",
        "start-step",
        "reasoning-start",
        "reasoning-delta",
        "reasoning-end",
        "text-start",
        "text-delta",
        "text-end",
        "finish-step",
        "finish",
    ]
    assert frames[3]["delta"] == "先想一下"
    assert frames[6]["delta"] == "你好"
    # 文本与推理的 id 各自成对
    assert frames[2]["id"] == frames[3]["id"] == frames[4]["id"]
    assert frames[5]["id"] == frames[6]["id"] == frames[7]["id"]
    assert frames[-1]["finishReason"] == "stop"
    assert res.text.rstrip().endswith("data: [DONE]")


def test_stream_writes_session_title(client: TestClient) -> None:
    """首句作为标题。"""
    client.post("/api/ai/chat-stream/thread-title", json=user_messages("  帮我 做 个 菜  "))

    sessions = client.get("/api/ai/sessions").json()["sessions"]
    item = next(s for s in sessions if s["thread_id"] == "thread-title")
    assert item["title"] == "帮我 做 个 菜"


def test_stream_rejects_empty_content(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-empty", json=user_messages("   "))
    assert res.status_code == 400
    assert isinstance(res.json()["detail"], str)


def test_stream_requires_messages(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-none", json={"messages": []})
    assert res.status_code == 422


def test_delete_session_removes_it_from_list(client: TestClient) -> None:
    client.post("/api/ai/chat-stream/thread-del", json=user_messages("hi"))
    assert client.delete("/api/ai/sessions/thread-del").json() == {"ok": True}
    assert client.get("/api/ai/sessions").json() == {"sessions": []}


def test_batch_delete_requires_ids(client: TestClient) -> None:
    res = client.post("/api/ai/sessions/batch-delete", json={"threadIds": []})
    assert res.status_code == 422


def test_history_is_empty_for_unknown_thread(client: TestClient) -> None:
    res = client.get("/api/ai/sessions/nope/messages")
    assert res.status_code == 200
    assert res.json() == {"messages": []}
