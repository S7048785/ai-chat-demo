"""会话清单与手写流式协议的测试。

不调真模型：把 AgentFactory.get 换成假 agent，验证「语义事件 → SSE 帧」这一段。
真实模型链路由人工冒烟（打一次真请求），不放自动化测试里烧 token。

DB 路径重定向到 tmp_path，避免污染仓库根 data/。
"""

import asyncio
import datetime as dt
import json
from collections.abc import AsyncIterator, Iterator
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage

from app.ai import checkpointer
from app.ai.agent import AgentFactory
from app.ai.checkpointer import CheckpointerService
from app.ai.events import UiRenderEvent
from app.ai.tools import build_today_date
from app.core import db
from app.main import app
from app.services.chat import ChatService


class FakeAgent:
    """按真实顺序产出：先思考、再正文、最后带用量的空块；同时记录被调用的入参。

    多 stream_mode 下每项是 `(mode, payload)`：messages 的 payload 是
    `(chunk, metadata)`，custom 的 payload 就是中间件写的 UI 事件本身。
    """

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        # 测试可以往里塞 UI 事件，模拟 UiRenderMiddleware 的产出
        self.ui_events: list[UiRenderEvent] = []

    async def astream(
        self, inputs: dict[str, Any], config: dict[str, Any], **kwargs: Any
    ) -> AsyncIterator[tuple[str, Any]]:
        self.calls.append({"inputs": inputs, "config": config, **kwargs})
        yield (
            "messages",
            (
                AIMessageChunk(content="", additional_kwargs={"reasoning_content": "先想一下"}),
                {"langgraph_node": "model"},
            ),
        )
        for event in self.ui_events:
            yield ("custom", event)
        yield ("messages", (AIMessageChunk(content="你好"), {"langgraph_node": "model"}))
        yield (
            "messages",
            (
                AIMessageChunk(
                    content="",
                    usage_metadata={"input_tokens": 3, "output_tokens": 2, "total_tokens": 5},
                ),
                {"langgraph_node": "model"},
            ),
        )


@pytest.fixture
def agent(monkeypatch: pytest.MonkeyPatch) -> FakeAgent:
    fake = FakeAgent()
    monkeypatch.setattr(AgentFactory, "get", lambda: fake)
    return fake


@pytest.fixture
def client(
    agent: FakeAgent, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> Iterator[TestClient]:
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
    assert frames[2]["usage"] == {"total_tokens": 5}

    # 没有 [DONE] 哨兵：done 就是终止帧，中途断流才能和成功区分开
    assert "[DONE]" not in res.text


def test_ui_render_frame_is_forwarded(client: TestClient, agent: FakeAgent) -> None:
    """custom 流的 UI 事件按原顺序夹在文本帧之间下发，不被丢弃也不改变协议。"""
    props = build_today_date(dt.date(2026, 12, 11))
    agent.ui_events.append(UiRenderEvent(id="call-1", payload=props))

    res = client.post("/api/ai/chat-stream/thread-ui", json=stream_request())

    frames = parse_frames(res.text)
    assert [f["type"] for f in frames] == [
        "reasoning-delta",
        "ui-render",
        "text-delta",
        "done",
    ]
    # 组件标识在 payload.component 里（判别字段），事件本身不再挂 component；
    # id 是工具调用 id，前端拿它当列表 key
    assert frames[1] == {
        "type": "ui-render",
        "id": "call-1",
        "payload": props.model_dump(),
    }
    assert frames[1]["payload"]["component"] == "date-card"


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


def test_stream_accumulates_usage_across_model_calls(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """一轮里多次模型调用：done 的 total 是累加值，与 get_history 的口径一致。"""
    calls = {"n": 0}

    class MultiCallAgent:
        """模拟带工具的一轮：两次模型调用，各回一份 usage。"""

        async def astream(
            self, inputs: dict[str, Any], config: dict[str, Any], **kwargs: Any
        ) -> AsyncIterator[tuple[str, Any]]:
            calls["n"] += 1
            yield (
                "messages",
                (
                    AIMessageChunk(
                        content="我查一下",
                        usage_metadata=_usage(302, 28, 330),
                    ),
                    {"langgraph_node": "model"},
                ),
            )
            yield (
                "messages",
                (
                    AIMessageChunk(
                        content="今天是 12 月 11 日",
                        usage_metadata=_usage(360, 25, 385),
                    ),
                    {"langgraph_node": "model"},
                ),
            )

    monkeypatch.setattr(AgentFactory, "get", lambda: MultiCallAgent())

    res = client.post("/api/ai/chat-stream/thread-usage", json=stream_request())

    frames = parse_frames(res.text)
    assert frames[-1] == {"type": "done", "usage": {"total_tokens": 715}}
    assert calls["n"] == 1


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


class FakeSaver:
    """只实现 aget_tuple 的假 checkpointer：直接喂一段消息序列。"""

    def __init__(self, messages: list[Any]) -> None:
        self._messages = messages

    async def aget_tuple(self, config: Any) -> Any:
        return SimpleNamespace(checkpoint={"channel_values": {"messages": self._messages}})


def test_history_replays_ui_payloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """历史回放：卡片从 ToolMessage.artifact 还原，且归属于紧随其后的 assistant 消息。"""
    props = build_today_date(dt.date(2026, 12, 11))
    messages = [
        HumanMessage(content="今天几号"),
        # 只带 tool_calls 的空消息：不该回显，否则每轮多一个空气泡
        AIMessage(content="", tool_calls=[{"name": "get_today_date", "args": {}, "id": "c1"}]),
        ToolMessage(content="今天公历 2026/12/11", tool_call_id="c1", artifact=props),
        AIMessage(content="今天是 12 月 11 日"),
    ]
    monkeypatch.setattr(CheckpointerService, "get", lambda: FakeSaver(messages))

    history = asyncio.run(ChatService.get_history("thread-x"))

    assert [m.role for m in history] == ["user", "assistant"]
    assistant = history[1]
    assert assistant.content == "今天是 12 月 11 日"
    assert len(assistant.ui) == 1
    # id 与实时流同源（工具调用 id），两条路径的列表 key 一致
    assert assistant.ui[0].id == "c1"
    assert assistant.ui[0].props.component == "date-card"
    assert assistant.ui[0].props.lunar.formatted == "农历丙午年十一月初三"
    # user 消息不带卡片
    assert history[0].ui == []


def test_history_skips_invalid_ui_payloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """产物不是合法 props 时静默跳过，不影响其余消息回放。"""
    messages = [
        HumanMessage(content="你好"),
        ToolMessage(content="纯文本结果", tool_call_id="c1", artifact="not-a-payload"),
        AIMessage(content="好的"),
    ]
    monkeypatch.setattr(CheckpointerService, "get", lambda: FakeSaver(messages))

    history = asyncio.run(ChatService.get_history("thread-y"))

    assert [m.role for m in history] == ["user", "assistant"]
    assert history[1].ui == []


def _usage(input_tokens: int, output_tokens: int, total_tokens: int) -> dict[str, int]:
    return {
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
    }


def test_history_accumulates_total_tokens_across_tool_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """一轮里多次模型调用：total 累加，只在最终答案上显示；过渡句 usage 置空。"""
    props = build_today_date(dt.date(2026, 12, 11))
    messages = [
        HumanMessage(content="今天几号"),
        # 过渡句：带 tool_call，有内容，usage 是第一次调用
        AIMessage(
            content="我查一下今天的日期。",
            tool_calls=[{"name": "get_today_date", "args": {}, "id": "c1"}],
            usage_metadata=_usage(302, 28, 330),
        ),
        ToolMessage(content="今天公历 2026/12/11", tool_call_id="c1", artifact=props),
        # 最终答案：不带 tool_call，usage 是第二次调用
        AIMessage(
            content="今天是 12 月 11 日",
            usage_metadata=_usage(360, 25, 385),
        ),
    ]
    monkeypatch.setattr(CheckpointerService, "get", lambda: FakeSaver(messages))

    history = asyncio.run(ChatService.get_history("thread-z"))

    assert [m.role for m in history] == ["user", "assistant", "assistant"]
    transition, final = history[1], history[2]

    # 过渡句保留内容，但不显示 usage
    assert transition.content == "我查一下今天的日期。"
    assert transition.usage is None

    # 最终答案：total 是两轮累加（330 + 385 = 715）
    assert final.usage is not None
    assert final.usage.total_tokens == 715
    # 卡片仍归属最终答案
    assert len(final.ui) == 1


def test_history_resets_total_per_user_turn(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """跨轮不累加：新的一条 user 消息会把累计清零。"""
    messages = [
        HumanMessage(content="第一问"),
        AIMessage(content="第一答", usage_metadata=_usage(10, 5, 15)),
        HumanMessage(content="第二问"),
        AIMessage(content="第二答", usage_metadata=_usage(20, 6, 26)),
    ]
    monkeypatch.setattr(CheckpointerService, "get", lambda: FakeSaver(messages))

    history = asyncio.run(ChatService.get_history("thread-w"))

    assert history[1].usage is not None and history[1].usage.total_tokens == 15
    assert history[3].usage is not None and history[3].usage.total_tokens == 26
