"""AI SDK UI Message Stream 协议编码。

把业务层的语义事件（`reasoning-delta` / `text-delta` / `done`）编排成 `useChat`
能消费的 SSE 帧。协议文档：https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol

**这一层不依赖 services**：接收的是「事件异步迭代器」，由路由层把 `ChatService` 接进来。
反过来做（在这里 import ChatService）会让 ai 包与 services 包双向依赖——
`services/chat.py` 本来就 import 了 `ai.agent`。
"""

import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

from app.core.config import settings

logger = logging.getLogger(__name__)

# 必须带这个头，useChat 才认这是 UI Message Stream（v1）
AI_SDK_STREAM_HEADERS = {"x-vercel-ai-ui-message-stream": "v1"}

DONE_FRAME = b"data: [DONE]\n\n"


def encode_frame(payload: dict[str, Any]) -> bytes:
    """一条 SSE 帧：`data: {json}` + 空行。"""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode()


async def encode_ui_message_stream(
    events: AsyncIterator[dict[str, Any]], *, label: str = "chat"
) -> AsyncIterator[bytes]:
    """把语义事件编排成 UI Message Stream 帧。

    块规则：文本与推理是两条独立的 start/delta/end 序列，同一时刻只有一个块打开。
    模型可能先输出 reasoning 再输出 text，也可能整轮只有 text（thinking 关闭时），
    所以遇到类型切换就关旧的、开新的。

    错误处理：流一旦开始，HTTP 状态码已经是 200，异常只能作为 `error` 帧下发，
    再补一个 `[DONE]` 收尾，避免客户端一直等下去。
    """
    message_id = f"msg_{uuid.uuid4().hex}"
    text_id = f"text_{uuid.uuid4().hex}"
    reasoning_id = f"reasoning_{uuid.uuid4().hex}"

    # 当前打开的块：None / "reasoning" / "text"
    block: str | None = None
    usage: dict[str, Any] | None = None

    def block_id(kind: str) -> str:
        return reasoning_id if kind == "reasoning" else text_id

    try:
        yield encode_frame({"type": "start", "messageId": message_id})
        yield encode_frame({"type": "start-step"})

        async for event in events:
            kind = event["type"]
            if kind == "done":
                usage = event.get("usage")
                continue

            next_block = "reasoning" if kind == "reasoning-delta" else "text"
            if block != next_block:
                if block is not None:
                    yield encode_frame({"type": f"{block}-end", "id": block_id(block)})
                yield encode_frame({"type": f"{next_block}-start", "id": block_id(next_block)})
                block = next_block

            yield encode_frame(
                {
                    "type": f"{next_block}-delta",
                    "id": block_id(next_block),
                    "delta": event["delta"],
                }
            )

        if block is not None:
            yield encode_frame({"type": f"{block}-end", "id": block_id(block)})

        yield encode_frame({"type": "finish-step"})
        finish: dict[str, Any] = {"type": "finish", "finishReason": "stop"}
        if usage:
            finish["messageMetadata"] = {"usage": usage}
        yield encode_frame(finish)
        yield DONE_FRAME

    except Exception as exc:  # noqa: BLE001 —— 任何异常都要变成 error 帧
        logger.exception("UI message stream 失败（%s）", label)
        detail = f"对话失败：{exc}" if settings.is_dev else "对话失败，请稍后重试"
        yield encode_frame({"type": "error", "errorText": detail})
        yield DONE_FRAME
