"""会话清单与手写流式协议的测试。

不调真模型：把 AgentFactory.get 换成假 agent，验证「语义事件 → SSE 帧」这一段。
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


class FakeAgent:
    """按真实顺序产出：先思考、再正文、最后带用量的空块；同时记录被调用的入参。"""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def astream(
        self, inputs: dict[str, Any], config: dict[str, Any], **kwargs: Any
    ) -> AsyncIterator[tuple[Any, dict]]:
        self.calls.append({"inputs": inputs, "config": config, **kwargs})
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
def agent(monkeypatch: pytest.MonkeyPatch) -> FakeAgent:
    fake = FakeAgent()
    monkeypatch.setattr(AgentFactory, "get", lambda: fake)
    return fake


@pytest.fixture
def client(agent: FakeAgent, tmp_path: Any, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(db, "SESSIONS_DB", tmp_path / "sessions.sqlite")
    monkeypatch.setattr(checkpointer, "CHECKPOINTS_DB", tmp_path / "checkpoints.sqlite")

    # with 语句才会触发 lifespan（建表 + 连 checkpointer）
    with TestClient(app) as test_client:
        yield test_client


def stream_request(
    text: str = "你好", images: list[str] | None = None, **flags: Any
) -> dict[str, Any]:
    """构造请求体：只有本轮这一条消息 + 开关，历史交给 checkpointer。"""
    body: dict[str, Any] = {"text": text, "images": images or []}
    body.update(flags)
    return body


def parse_frames(body: str) -> list[dict]:
    frames = []
    for block in body.split("\n\n"):
        line = block.strip()
        if not line.startswith("data:"):
            continue
        payload = line[len("data:") :].strip()
        if payload:
            frames.append(json.loads(payload))
    return frames


def test_sessions_start_empty(client: TestClient) -> None:
    res = client.get("/api/ai/sessions")
    assert res.status_code == 200
    assert res.json() == {"sessions": []}


def test_stream_uses_handrolled_protocol(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-1", json=stream_request())

    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    # 关掉代理缓冲，否则流式内容会被攒住
    assert res.headers["x-accel-buffering"] == "no"

    frames = parse_frames(res.text)
    assert [f["type"] for f in frames] == ["reasoning-delta", "text-delta", "done"]
    assert frames[0]["delta"] == "先想一下"
    assert frames[1]["delta"] == "你好"
    assert frames[2]["usage"] == {"input_tokens": 3, "output_tokens": 2, "total_tokens": 5}

    # 没有 [DONE] 哨兵：done 就是终止帧，中途断流才能和成功区分开
    assert "[DONE]" not in res.text


def test_only_last_user_message_reaches_agent(client: TestClient, agent: FakeAgent) -> None:
    """请求体里只有一条消息，喂给 agent 的也就只有这一条。"""
    client.post("/api/ai/chat-stream/thread-history", json=stream_request("第二条"))

    sent = agent.calls[0]["inputs"]["messages"]
    assert len(sent) == 1
    assert sent[0].content == "第二条"
    assert agent.calls[0]["config"]["configurable"]["thread_id"] == "thread-history"


def test_images_become_multimodal_content(client: TestClient, agent: FakeAgent) -> None:
    url = "https://cdn.test/a.png"
    client.post("/api/ai/chat-stream/thread-image", json=stream_request("看图", [url]))

    content = agent.calls[0]["inputs"]["messages"][0].content
    assert isinstance(content, list)
    assert {"type": "text", "text": "看图"} in content
    assert {"type": "image_url", "image_url": {"url": url}} in content


def test_flags_reach_agent(client: TestClient, agent: FakeAgent) -> None:
    client.post("/api/ai/chat-stream/thread-fwd", json=stream_request(thinking=False, search=True))
    assert agent.calls[0]["context"] == {"thinking": False, "search": True}


def test_flags_default_to_on(client: TestClient, agent: FakeAgent) -> None:
    client.post("/api/ai/chat-stream/thread-default", json=stream_request())
    assert agent.calls[0]["context"] == {"thinking": True, "search": True}


def test_stream_writes_session_title(client: TestClient) -> None:
    """首句作为标题。"""
    client.post("/api/ai/chat-stream/thread-title", json=stream_request("  帮我 做 个 菜  "))

    sessions = client.get("/api/ai/sessions").json()["sessions"]
    item = next(s for s in sessions if s["thread_id"] == "thread-title")
    assert item["title"] == "帮我 做 个 菜"


def test_stream_rejects_empty_content(client: TestClient) -> None:
    res = client.post("/api/ai/chat-stream/thread-empty", json=stream_request("   "))
    assert res.status_code == 400
    assert isinstance(res.json()["detail"], str)


def test_stream_accepts_image_only(client: TestClient) -> None:
    """纯图片消息不要求文本；标题兜底成「[图片]」。"""
    res = client.post(
        "/api/ai/chat-stream/thread-img-only",
        json=stream_request("", ["https://cdn.test/a.png"]),
    )
    assert res.status_code == 200

    sessions = client.get("/api/ai/sessions").json()["sessions"]
    item = next(s for s in sessions if s["thread_id"] == "thread-img-only")
    assert item["title"] == "[图片]"


def test_delete_session_removes_it_from_list(client: TestClient) -> None:
    client.post("/api/ai/chat-stream/thread-del", json=stream_request("hi"))
    assert client.delete("/api/ai/sessions/thread-del").json() == {"ok": True}
    assert client.get("/api/ai/sessions").json() == {"sessions": []}


def test_batch_delete_requires_ids(client: TestClient) -> None:
    res = client.post("/api/ai/sessions/batch-delete", json={"threadIds": []})
    assert res.status_code == 422


def test_history_is_empty_for_unknown_thread(client: TestClient) -> None:
    res = client.get("/api/ai/sessions/nope/messages")
    assert res.status_code == 200
    assert res.json() == {"messages": []}
