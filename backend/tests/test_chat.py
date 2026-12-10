"""会话清单与 AG-UI 流式协议的测试。

不调真模型：把 AgentFactory.get 换成假 agent，验证「语义事件 → AG-UI 事件流」这一段。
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


def agui_request(
    thread_id: str,
    text: str = "你好",
    images: list[str] | None = None,
    **forwarded: Any,
) -> dict:
    """构造 AG-UI 的 RunAgentInput：只带一条 user 消息，历史交给 checkpointer。"""
    content: list[dict] = []
    if text:
        content.append({"type": "text", "text": text})
    for url in images or []:
        content.append(
            {"type": "image", "source": {"type": "url", "value": url, "mimeType": "image/png"}}
        )
    body: dict = {
        "threadId": thread_id,
        "runId": "run-1",
        "messages": [{"id": "u1", "role": "user", "content": content}],
    }
    if forwarded:
        body["forwardedProps"] = forwarded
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


def test_stream_uses_agui_protocol(client: TestClient) -> None:
    res = client.post("/api/ai/agent", json=agui_request("thread-1"))

    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    # 不再是 AI SDK 的 UI Message Stream，旧头不能出现
    assert "x-vercel-ai-ui-message-stream" not in res.headers

    frames = parse_frames(res.text)
    assert [f["type"] for f in frames] == [
        "RUN_STARTED",
        "STEP_STARTED",
        "REASONING_START",
        "REASONING_MESSAGE_START",
        "REASONING_MESSAGE_CONTENT",
        "REASONING_MESSAGE_END",
        "REASONING_END",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "STEP_FINISHED",
        "RUN_FINISHED",
    ]
    # run 边界带上客户端给的 id
    assert frames[0]["threadId"] == "thread-1"
    assert frames[0]["runId"] == "run-1"

    # 推理是「过程 + 消息」两层，内层消息的 role 固定 reasoning
    assert frames[2]["messageId"] == frames[3]["messageId"]
    assert frames[3]["role"] == "reasoning"
    assert frames[4]["delta"] == "先想一下"

    # 正文一条消息，role 固定 assistant
    assert frames[7]["role"] == "assistant"
    assert frames[8]["delta"] == "你好"

    # 两条序列各自成组，id 互不干扰
    reasoning_ids = {f["messageId"] for f in frames[2:7]}
    text_ids = {f["messageId"] for f in frames[7:10]}
    assert len(reasoning_ids) == len(text_ids) == 1
    assert reasoning_ids != text_ids

    assert frames[10]["stepName"] == frames[1]["stepName"]
    assert frames[-1]["usage"] == [{"inputTokens": 3, "outputTokens": 2, "totalTokens": 5}]
    # AG-UI 没有 [DONE] 哨兵，靠 RUN_FINISHED 收尾
    assert not res.text.rstrip().endswith("[DONE]")


def test_only_last_user_message_reaches_agent(client: TestClient, agent: FakeAgent) -> None:
    """前端即便回传全量历史，也只把最后一条喂给 agent（历史由 checkpointer 续）。"""
    body = agui_request("thread-history", text="第二条")
    body["messages"].insert(0, {"id": "u0", "role": "user", "content": "第一条"})
    client.post("/api/ai/agent", json=body)

    sent = agent.calls[0]["inputs"]["messages"]
    assert len(sent) == 1
    assert sent[0].content == "第二条"
    assert agent.calls[0]["config"]["configurable"]["thread_id"] == "thread-history"


def test_forwarded_props_reach_agent(client: TestClient, agent: FakeAgent) -> None:
    client.post("/api/ai/agent", json=agui_request("thread-fwd", thinking=False, search=True))
    assert agent.calls[0]["context"] == {"thinking": False, "search": True}


def test_forwarded_props_default_to_on(client: TestClient, agent: FakeAgent) -> None:
    client.post("/api/ai/agent", json=agui_request("thread-default"))
    assert agent.calls[0]["context"] == {"thinking": True, "search": True}


def test_stream_writes_session_title(client: TestClient) -> None:
    """首句作为标题。"""
    client.post("/api/ai/agent", json=agui_request("thread-title", "  帮我 做 个 菜  "))

    sessions = client.get("/api/ai/sessions").json()["sessions"]
    item = next(s for s in sessions if s["thread_id"] == "thread-title")
    assert item["title"] == "帮我 做 个 菜"


def test_stream_rejects_empty_content(client: TestClient) -> None:
    res = client.post("/api/ai/agent", json=agui_request("thread-empty", "   "))
    assert res.status_code == 400
    assert isinstance(res.json()["detail"], str)


def test_stream_rejects_blank_thread_id(client: TestClient) -> None:
    res = client.post("/api/ai/agent", json=agui_request("   "))
    assert res.status_code == 400


def test_stream_requires_run_agent_input(client: TestClient) -> None:
    # 缺 threadId / runId：RunAgentInput 的必填字段，交给 FastAPI 报 422
    res = client.post("/api/ai/agent", json={"messages": []})
    assert res.status_code == 422


def test_stream_requires_user_message(client: TestClient) -> None:
    res = client.post(
        "/api/ai/agent",
        json={"threadId": "thread-none", "runId": "run-1", "messages": []},
    )
    assert res.status_code == 400


def test_delete_session_removes_it_from_list(client: TestClient) -> None:
    client.post("/api/ai/agent", json=agui_request("thread-del", "hi"))
    assert client.delete("/api/ai/sessions/thread-del").json() == {"ok": True}
    assert client.get("/api/ai/sessions").json() == {"sessions": []}


def test_batch_delete_requires_ids(client: TestClient) -> None:
    res = client.post("/api/ai/sessions/batch-delete", json={"threadIds": []})
    assert res.status_code == 422


def test_history_is_empty_for_unknown_thread(client: TestClient) -> None:
    res = client.get("/api/ai/sessions/nope/messages")
    assert res.status_code == 200
    assert res.json() == {"messages": []}
