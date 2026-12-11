"""对话本身的三种事件：增量（思考/正文）与终态（done / error）。

对应前端 `features/chat/lib/stream-chat.ts` 的 `ChatStreamEvent` 里非 UI 的那部分。
"""

from typing import Literal

from app.ai.events.base import BaseStreamEvent
from app.api.schemas.chat import TokenUsage


class ReasoningDeltaEvent(BaseStreamEvent):
    """思考链（DeepSeek 的 reasoning_content）增量。"""

    type: Literal["reasoning-delta"] = "reasoning-delta"
    delta: str


class TextDeltaEvent(BaseStreamEvent):
    """正文增量。"""

    type: Literal["text-delta"] = "text-delta"
    delta: str


class DoneEvent(BaseStreamEvent):
    """本轮成功结束，也是流的终止帧（没有 `[DONE]` 哨兵）。

    `usage` 是归一后的 token 统计（见 `TokenUsage`）；为空表示这一轮模型没回用量。
    """

    type: Literal["done"] = "done"
    usage: TokenUsage | None = None


class ErrorEvent(BaseStreamEvent):
    """本轮失败。发出后流即结束，不再补 `done` —— 成功与失败是两种明确的终态。"""

    type: Literal["error"] = "error"
    detail: str
