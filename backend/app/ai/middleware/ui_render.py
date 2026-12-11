"""工具执行完后，把结构化产物翻译成 A2UI 渲染事件。

**为什么在这里翻译，而不是让工具自己发事件**：
工具只负责算数据（`date.py` 不知道 SSE、不知道事件类型）。
「这份数据是不是组件 props」由 `UiProps` 判别联合判定 —— 中间件只做校验和转发，
不认识任何具体工具或组件，加组件不用改这里。

**为什么用 custom stream**：`stream_mode="messages"` 只吐模型 token，
工具结果（ToolMessage）不在其中。`get_stream_writer()` 往 custom 流里写，
`services/chat.py` 用 `stream_mode=["messages", "custom"]` 同时消费两路。

翻译规则单独抽成纯函数 `to_ui_event`，不依赖任何运行上下文，可以直接单测。
"""

import logging
from collections.abc import Awaitable, Callable

from langchain.agents.middleware import AgentMiddleware
from langchain.agents.middleware.types import AgentState, ToolCallRequest
from langchain_core.messages import ToolMessage
from langgraph.config import get_stream_writer
from langgraph.types import Command

from app.ai.events.ui import UiRenderEvent, parse_ui_props
from app.ai.middleware.context import ModelOptions

logger = logging.getLogger(__name__)

# 事件出口：默认走 LangGraph 的 custom stream，测试里可以注入一个记录器
type UiWriter = Callable[[UiRenderEvent], None]


def to_ui_event(message: ToolMessage) -> UiRenderEvent | None:
    """ToolMessage → UI 渲染事件；产物不是合法 props 时返回 None。

    「合法」的判定完全交给 `parse_ui_props`（与历史回放同一个入口）：
    纯文本工具（artifact 是 str）、字段缺失、component 不认识，都自然落在 None 上。

    id 取工具调用 id：同一轮内唯一、落进 checkpoint 后也不变，所以实时流和历史回放
    拿到的是同一个 key。
    """
    props = parse_ui_props(message.artifact)
    if props is None:
        logger.debug("工具 %s 的产物不是 UI props，跳过渲染事件", message.name)
        return None
    # tool_call_id 理论上必有；退化到消息 id，最后兜一个常量，避免空 key 让 React 报警
    event_id = message.tool_call_id or message.id or "ui"
    return UiRenderEvent(id=event_id, payload=props)


def _stream_writer() -> UiWriter | None:
    """取当前运行的 custom stream writer。

    非流式调用（`invoke`）时上下文里没有 writer，`get_stream_writer()` 会抛
    `RuntimeError`。那种场景本来就没人消费 UI 事件，返回 None 跳过即可，
    不该让整个工具调用失败。
    """
    try:
        return get_stream_writer()
    except RuntimeError:
        return None


class UiRenderMiddleware(AgentMiddleware[AgentState[object], ModelOptions, object]):
    """不改工具结果，只在旁边补一条 UI 事件。

    `ModelOptions` 只是泛型占位：`create_agent(context_schema=ModelOptions)` 要求
    列表里每个中间件的 ContextT 一致，本中间件并不读 context。
    """

    def __init__(self, *, write: UiWriter | None = None) -> None:
        self._write = write

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[object]]],
    ) -> ToolMessage | Command[object]:
        result = await handler(request)
        if isinstance(result, ToolMessage):
            event = to_ui_event(result)
            if event is not None:
                writer = self._write or _stream_writer()
                if writer is not None:
                    writer(event)
        return result
