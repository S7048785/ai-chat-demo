"""A2UI 翻译层测试：ToolMessage 的结构化产物 → 渲染事件。

只测纯函数 `parse_ui_props` / `to_ui_event` 与中间件的接线，
不碰真实模型、不碰 LangGraph 运行时。
"""

import asyncio
from typing import cast

from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import ToolMessage

from app.ai.events import UiRenderEvent, parse_ui_props
from app.ai.middleware.ui_render import UiRenderMiddleware, to_ui_event
from app.ai.tools import build_today_date, get_today_date

PAYLOAD = {
    "component": "date-card",
    "solar": {"year": 2026, "month": 12, "day": 11, "formatted": "2026/12/11"},
    "lunar": {"year": 2026, "month": 11, "day": 3, "formatted": "农历丙午年十一月初三"},
}


def tool_message(name: str, artifact: object) -> ToolMessage:
    return ToolMessage(content="ok", tool_call_id="call-1", name=name, artifact=artifact)


def test_valid_payload_becomes_props() -> None:
    props = parse_ui_props(PAYLOAD)

    assert props is not None
    assert props.component == "date-card"
    assert props.lunar.formatted == "农历丙午年十一月初三"


def test_unknown_component_is_rejected() -> None:
    """component 不认识就当没有 —— 判别字段就是组件白名单。"""
    assert parse_ui_props({**PAYLOAD, "component": "weather-card"}) is None


def test_missing_field_is_rejected() -> None:
    """缺必填字段不硬转，宁可不出卡片。"""
    assert parse_ui_props({"component": "date-card", "solar": PAYLOAD["solar"]}) is None


def test_non_dict_artifact_is_rejected() -> None:
    """纯文本工具的产物是 str，自然落在 None 上。"""
    assert parse_ui_props("纯文本") is None


def test_to_ui_event_wraps_props() -> None:
    event = to_ui_event(tool_message("get_today_date", PAYLOAD))

    assert isinstance(event, UiRenderEvent)
    assert event.payload.component == "date-card"
    # id 取工具调用 id：前端当列表 key，实时与回放要拿到同一个值
    assert event.id == "call-1"


def test_model_artifact_is_accepted() -> None:
    """实时路径传进来的是 pydantic 模型（落盘前），必须也认 —— 否则实时流不发卡片。

    这是踩过的坑：只判 `isinstance(artifact, dict)` 会让卡片「发消息看不到、
    刷新才出现」，因为两条路径的形态不同。
    """
    props = build_today_date()

    assert parse_ui_props(props) is props
    event = to_ui_event(tool_message("get_today_date", props))
    assert event is not None
    assert event.payload.component == "date-card"


def test_tool_payload_round_trips() -> None:
    """工具真实产出的 dict 能被解析回 props —— 生成端与解析端不会漂移。"""
    message = get_today_date.invoke(
        {"type": "tool_call", "id": "call-1", "name": "get_today_date", "args": {}}
    )

    props = parse_ui_props(message.artifact)
    assert props is not None
    assert props.component == "date-card"


def test_middleware_writes_event_after_tool_call() -> None:
    """中间件不改工具结果，只在旁边补一条 UI 事件。"""
    written: list[UiRenderEvent] = []
    middleware = UiRenderMiddleware(write=written.append)
    result = tool_message("get_today_date", PAYLOAD)

    async def handler(_request: ToolCallRequest) -> ToolMessage:
        return result

    # 中间件只把 request 原样转给 handler，内容无关紧要
    returned = asyncio.run(middleware.awrap_tool_call(cast("ToolCallRequest", None), handler))

    assert returned is result
    assert len(written) == 1
    assert written[0].payload.component == "date-card"
