"""A2UI 端到端：真实 agent 图 + 假模型，验证「工具执行 → UI 事件进 custom 流」。

这里不碰真模型（不烧 token），但走的是真实的 `create_agent` 图、真实 ToolNode、
真实 middleware 链 —— 唯一假的是模型的回答脚本。所以能证明：

- `awrap_tool_call` 在工具节点里确实被调用；
- `get_stream_writer()` 在该钩子里拿得到 writer（这是整套设计最容易失效的一环）；
- `stream_mode=["messages", "custom"]` 的产物形状是 `(mode, payload)`。

真模型的冒烟（工具是否被正确调用）仍由人工打一次真请求完成。
"""

import asyncio
from collections.abc import Sequence
from typing import Any

from langchain.agents import create_agent
from langchain.agents.middleware.types import InputAgentState
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import BaseTool
from langgraph.types import StreamMode

from app.ai.events import UiRenderEvent
from app.ai.middleware.ui_render import UiRenderMiddleware
from app.ai.tools import ALL_TOOLS


class ScriptedChatModel(BaseChatModel):
    """按脚本逐轮回话的最小模型：不实现流式，工具调用原样返回。"""

    responses: list[AIMessage]

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        return ChatResult(generations=[ChatGeneration(message=self.responses.pop(0))])

    # 签名刻意简化：只为了让 create_agent 能绑定工具，脚本模型不会真的走 tool_choice 逻辑
    def bind_tools(
        self, tools: Sequence[BaseTool], **kwargs: Any
    ) -> "ScriptedChatModel":
        return self


def test_tool_call_emits_ui_event_on_custom_stream() -> None:
    model = ScriptedChatModel(
        responses=[
            AIMessage(
                content="查一下",
                tool_calls=[{"name": "get_today_date", "args": {}, "id": "call-1"}],
            ),
            AIMessage(content="今天是 12 月 11 日"),
        ]
    )
    agent = create_agent(
        model=model,
        tools=ALL_TOOLS,
        middleware=[UiRenderMiddleware()],
    )

    async def collect() -> list[tuple[str, object]]:
        parts: list[tuple[str, object]] = []
        inputs: InputAgentState = {"messages": [HumanMessage(content="今天几号")]}
        # 显式标注：字面量列表会被推断成 list[str]，匹配不上重载要求的 Literal 联合
        modes: list[StreamMode] = ["messages", "custom"]
        async for mode, payload in agent.astream(
            inputs,
            stream_mode=modes,
        ):
            parts.append((mode, payload))
        return parts

    parts = asyncio.run(collect())

    # 1. 工具真的执行了，模型也拿到了结果
    tool_messages = [
        payload[0]
        for mode, payload in parts
        if mode == "messages" and isinstance(payload, tuple) and isinstance(payload[0], ToolMessage)
    ]
    assert len(tool_messages) == 1
    assert tool_messages[0].name == "get_today_date"

    # 2. custom 流里有一条完整的渲染事件，payload 就是工具的 artifact
    ui_events = [payload for mode, payload in parts if mode == "custom"]
    assert len(ui_events) == 1
    event = ui_events[0]
    assert isinstance(event, UiRenderEvent)
    assert event.payload.component == "date-card"
    assert event.payload.solar.year == 2026
