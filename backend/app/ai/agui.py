"""AG-UI 协议层：请求解析 + 事件流编码。

两个方向，各自只做一件事：

- **入**：`RunAgentInput`（AG-UI 标准请求体）→ 业务需要的 `(text, images, thinking, search)`。
- **出**：业务层的语义事件（`reasoning-delta` / `text-delta` / `done`）→ AG-UI 事件 → SSE 帧。

**这一层不依赖 services**：接收的是「事件异步迭代器」，由路由层把 `ChatService` 接进来。
反过来做会让 ai 包与 services 包双向依赖（`services/chat.py` 本来就 import 了 `ai.agent`）。

协议文档：https://docs.ag-ui.com/concepts/events
编码器用 `ag_ui.encoder.EventEncoder`，输出 `data: {json}\\n\\n`，content-type `text/event-stream`。
"""

import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

from ag_ui.core import (
    BaseEvent,
    ImagePart,
    Message,
    ReasoningEndEvent,
    ReasoningMessageContentEvent,
    ReasoningMessageEndEvent,
    ReasoningMessageStartEvent,
    ReasoningStartEvent,
    RunErrorEvent,
    RunFinishedEvent,
    RunStartedEvent,
    StepFinishedEvent,
    StepStartedEvent,
    TextMessageContentEvent,
    TextMessageEndEvent,
    TextMessageStartEvent,
    TextPart,
    TokenUsage,
    UserMessage,
)
from ag_ui.encoder import EventEncoder

from app.core.config import settings
from app.exceptions import AppError

logger = logging.getLogger(__name__)

# 一次 run 只有一个 step：聊天没有多步编排，留个名字方便以后加工具节点
STEP_NAME = "chat"


def extract_user_message(messages: list[Message]) -> tuple[str, list[str]]:
    """从 AG-UI 消息数组里取**最后一条** user 消息的文本与图片 url。

    只认两种 content part：
    - `TextPart`  → 拼成纯文本
    - `ImagePart` → 且 `source.type == "url"`，取 url（OSS 公网地址，不是 base64）

    其余 part（audio / video / document / data 源图片）忽略 —— 前端只会发文本和
    OSS 图片。内容全空时抛 400，而不是开流之后再补 error 帧。
    """
    last_user = next((m for m in reversed(messages) if isinstance(m, UserMessage)), None)
    if last_user is None:
        raise AppError("请求里没有 user 消息", status_code=400, code="bad_request")

    content = last_user.content
    if isinstance(content, str):
        text, images = content, []
    else:
        texts: list[str] = []
        images = []
        for part in content:
            if isinstance(part, TextPart):
                texts.append(part.text)
            elif isinstance(part, ImagePart):
                source = part.source
                if getattr(source, "type", None) == "url":
                    url = getattr(source, "value", None)
                    if isinstance(url, str) and url:
                        images.append(url)
        text = "".join(texts)

    if not text.strip() and not images:
        raise AppError("text 与 images 不能同时为空", status_code=400, code="bad_request")
    return text, images


def _token_usage(usage: dict[str, Any]) -> list[TokenUsage]:
    """LangChain 的 usage_metadata → AG-UI TokenUsage。

    只映射两边都有的字段；provider / model 这类信息我们这层拿不到，留空。
    """
    return [
        TokenUsage(
            input_tokens=usage.get("input_tokens"),
            output_tokens=usage.get("output_tokens"),
            total_tokens=usage.get("total_tokens"),
            reasoning_tokens=usage.get("reasoning_tokens"),
        )
    ]


def _open_block(kind: str, ids: dict[str, str]) -> list[BaseEvent]:
    """打开一个内容块：推理比正文多一层外层容器。

    AG-UI 的推理是「过程 + 消息」两级：
    `REASONING_START`（过程边界）→ `REASONING_MESSAGE_START`（一条推理消息）。
    正文只有一级：`TEXT_MESSAGE_START`。
    """
    if kind == "reasoning":
        return [
            ReasoningStartEvent(message_id=ids["reasoning"]),
            ReasoningMessageStartEvent(message_id=ids["reasoning"], role="reasoning"),
        ]
    return [TextMessageStartEvent(message_id=ids["text"], role="assistant")]


def _close_block(kind: str, ids: dict[str, str]) -> list[BaseEvent]:
    """关闭内容块：与 `_open_block` 严格逆序配对。"""
    if kind == "reasoning":
        return [
            ReasoningMessageEndEvent(message_id=ids["reasoning"]),
            ReasoningEndEvent(message_id=ids["reasoning"]),
        ]
    return [TextMessageEndEvent(message_id=ids["text"])]


async def encode_agui_stream(
    events: AsyncIterator[dict[str, Any]],
    *,
    thread_id: str,
    run_id: str,
    label: str = "chat",
) -> AsyncIterator[str]:
    """把语义事件编排成 AG-UI 事件流。

    块规则与语义事件源的约定一致：文本与推理是两条独立序列，同一时刻只开一个块；
    遇到类型切换就关旧的、开新的。模型可能先推理再回答，也可能整轮只有正文。

    错误处理：流一旦开始，HTTP 状态码已经是 200，异常只能作为 `RUN_ERROR` 下发。
    按协议，`RUN_ERROR` 之后不再有任何事件，所以不进 `RUN_FINISHED` 分支。
    """
    encoder = EventEncoder()

    # 两条序列各自固定一个 id：前端按 id 归类，文本与推理互不干扰。
    # 一次 run 内模型只产生一条 assistant 消息，所以 run 级唯一就够。
    ids = {
        "text": f"msg_{uuid.uuid4().hex}",
        "reasoning": f"rmsg_{uuid.uuid4().hex}",
    }

    block: str | None = None
    usage: dict[str, Any] | None = None

    try:
        yield encoder.encode(RunStartedEvent(thread_id=thread_id, run_id=run_id))
        yield encoder.encode(StepStartedEvent(step_name=STEP_NAME))

        async for event in events:
            kind = event["type"]
            if kind == "done":
                usage = event.get("usage")
                continue

            next_block = "reasoning" if kind == "reasoning-delta" else "text"
            if block != next_block:
                if block is not None:
                    for item in _close_block(block, ids):
                        yield encoder.encode(item)
                for item in _open_block(next_block, ids):
                    yield encoder.encode(item)
                block = next_block

            delta = event["delta"]
            if next_block == "reasoning":
                yield encoder.encode(
                    ReasoningMessageContentEvent(message_id=ids["reasoning"], delta=delta)
                )
            else:
                yield encoder.encode(TextMessageContentEvent(message_id=ids["text"], delta=delta))

        if block is not None:
            for item in _close_block(block, ids):
                yield encoder.encode(item)

        yield encoder.encode(StepFinishedEvent(step_name=STEP_NAME))
        yield encoder.encode(
            RunFinishedEvent(
                thread_id=thread_id,
                run_id=run_id,
                usage=_token_usage(usage) if usage else None,
            )
        )

    except Exception as exc:  # noqa: BLE001 —— 任何异常都要变成 RUN_ERROR
        logger.exception("AG-UI 事件流失败（%s）", label)
        detail = f"对话失败：{exc}" if settings.is_dev else "对话失败，请稍后重试"
        yield encoder.encode(RunErrorEvent(message=detail, code="chat_failed"))
