"""流式协议的 SSE 编码：事件模型 → `data: {json}\n\n`。

事件本身定义在 `app/ai/events.py`（那边才是契约），这里只负责三件协议相关的事：

1. 序列化成 SSE 帧（`exclude_none` 让 `usage` 为空时不出现该字段）；
2. 异常兜底——流一旦开始，HTTP 状态码已经是 200，异常只能作为 `ErrorEvent` 下发；
3. 响应头（关掉代理缓冲，否则前端看起来像「一次性吐完」）。

**这一层不依赖 services**：接收的是「事件异步迭代器」，由路由层把 `ChatService`
接进来。反过来做会让 ai 包与 services 包双向依赖（`services/chat.py` 本来就
import 了 `ai.agent`）。
"""

import logging
from collections.abc import AsyncIterator

from app.ai.events import ErrorEvent, StreamEvent
from app.core.config import settings

logger = logging.getLogger(__name__)

# 关掉代理缓冲，否则流式内容会被攒住，前端看起来像「一次性吐完」
STREAM_HEADERS = {
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no",
}


def encode_frame(event: StreamEvent) -> str:
    """一条 SSE 帧：`data: {json}` + 空行。"""
    return f"data: {event.model_dump_json(exclude_none=True)}\n\n"


async def encode_stream(
    events: AsyncIterator[StreamEvent], *, label: str = "chat"
) -> AsyncIterator[str]:
    """把事件流转成 SSE 帧，异常时补一条 `ErrorEvent`。

    错误文案按环境切换：dev 带上原始异常，线上只给通用提示（避免泄露内部细节）。
    发完 `error` 就结束，不再补 `done`。
    """
    try:
        async for event in events:
            yield encode_frame(event)
    except Exception as exc:  # noqa: BLE001 —— 任何异常都要变成 error 帧
        logger.exception("流式对话失败（%s）", label)
        detail = f"对话失败：{exc}" if settings.is_dev else "对话失败，请稍后重试"
        yield encode_frame(ErrorEvent(detail=detail))
