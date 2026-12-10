"""流式协议的事件模型 —— 前后端契约的**唯一事实来源**。

线上每一帧的 JSON 就是这些模型的 `model_dump_json()`（见 `app/ai/stream.py`），
四个事件与前端 `features/chat/lib/stream-chat.ts` 的 `ChatStreamEvent` 一一对应：

| 事件 | 线上 JSON | 含义 |
| --- | --- | --- |
| `ReasoningDeltaEvent` | `{"type":"reasoning-delta","delta":"…"}` | 思考链增量 |
| `TextDeltaEvent` | `{"type":"text-delta","delta":"…"}` | 正文增量 |
| `DoneEvent` | `{"type":"done","usage":{…}}` | 本轮成功结束 |
| `ErrorEvent` | `{"type":"error","detail":"…"}` | 本轮失败（此后不再有帧） |

为什么用类而不是 dict：
- `type` 由 `Literal` 钉死，生产者写错类型当场就报，不会等到前端解析失败；
- 字段缺失/拼错由 Pydantic 校验（`delta` 必填、`detail` 必填）；
- 序列化集中在编码器，业务层只管"发生了什么"，不关心 JSON 长什么样。

改这里等于改前后端契约：**同时改** `stream-chat.ts` 的 `ChatStreamEvent`。
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.api.schemas.chat import TokenUsage


class BaseStreamEvent(BaseModel):
    """所有流式事件的公共基类。事件是不可变的快照，建好就该原样发出。"""

    model_config = ConfigDict(frozen=True)

    type: str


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


# 业务层产出、编码器消费的类型；加新事件时同时扩这里
StreamEvent = ReasoningDeltaEvent | TextDeltaEvent | DoneEvent | ErrorEvent
