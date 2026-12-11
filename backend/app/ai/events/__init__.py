"""流式协议的事件模型 —— 前后端契约的**唯一事实来源**。

按职责拆成三个模块，这里只做汇总导出（外部一律 `from app.ai.events import X`，
不要直接 import 子模块，方便以后挪位置）：

| 模块 | 内容 |
| --- | --- |
| `base.py` | `BaseStreamEvent`，不可变快照 + `type` 字段 |
| `chat.py` | `ReasoningDeltaEvent` / `TextDeltaEvent` / `DoneEvent` / `ErrorEvent` |
| `ui.py` | `UiRenderEvent` + `parse_ui_props`（A2UI 组件流；payload 契约在 `api/schemas/ui.py`） |

线上每一帧的 JSON 就是这些模型的 `model_dump_json()`（见 `app/ai/stream.py`）。
为什么用类而不是 dict：`type` 由 `Literal` 钉死，生产者写错当场就报；字段缺失/拼错由
Pydantic 校验；序列化集中在编码器，业务层只管「发生了什么」。

改这里等于改前后端契约：**同时改** `features/chat/lib/stream-chat.ts` 的
`ChatStreamEvent`。加新事件时记得扩下面的 `StreamEvent` 联合。
"""

from app.ai.events.base import BaseStreamEvent
from app.ai.events.chat import (
    DoneEvent,
    ErrorEvent,
    ReasoningDeltaEvent,
    TextDeltaEvent,
)
from app.ai.events.ui import UiRenderEvent, parse_ui_props

# 业务层产出、编码器消费的类型；加新事件时同时扩这里
StreamEvent = ReasoningDeltaEvent | TextDeltaEvent | DoneEvent | ErrorEvent | UiRenderEvent

__all__ = [
    "BaseStreamEvent",
    "DoneEvent",
    "ErrorEvent",
    "ReasoningDeltaEvent",
    "StreamEvent",
    "TextDeltaEvent",
    "UiRenderEvent",
    "parse_ui_props",
]
