"""聊天相关路由：会话清单、历史、删除、流式对话。

流式对话的响应格式是 **AI SDK 的 UI Message Stream 协议**（不是自定义格式）：
- 响应头 `x-vercel-ai-ui-message-stream: v1`
- 帧为 `data: {json}` + 空行，结尾 `data: [DONE]`

协议文档：https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol
帧的编排（start / start-step / 块级 start-delta-end / finish-step / finish）
放在本文件，service 只产出语义事件（reasoning-delta / text-delta / done），
这样换模型或换存储都不影响协议。
"""

import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.api.schemas.chat import (
    BatchDeleteRequest,
    BatchDeleteResponse,
    ChatStreamRequest,
    HistoryResponse,
    SessionListResponse,
)
from app.core.config import settings
from app.services.chat import ChatService, extract_user_message, make_title
from app.services.session_store import SessionStore

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["chat"])

# 必须带这个头，useChat 才认这是 UI Message Stream（v1）
AI_SDK_STREAM_HEADERS = {"x-vercel-ai-ui-message-stream": "v1"}

DONE_FRAME = b"data: [DONE]\n\n"


def _frame(payload: dict[str, Any]) -> bytes:
    """一条 SSE 帧：`data: {json}` + 空行。"""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode()


@router.get("/sessions", response_model=SessionListResponse, summary="会话列表（侧边栏）")
async def list_sessions() -> SessionListResponse:
    return SessionListResponse(sessions=SessionStore.list_all())


@router.post(
    "/sessions/batch-delete",
    response_model=BatchDeleteResponse,
    summary="批量删除会话（清单 + 对话历史）",
)
async def batch_delete_sessions(payload: BatchDeleteRequest) -> BatchDeleteResponse:
    SessionStore.delete_many(payload.thread_ids)
    await ChatService.delete_sessions(payload.thread_ids)
    return BatchDeleteResponse(deleted=len(payload.thread_ids))


@router.get(
    "/sessions/{thread_id}/messages",
    response_model=HistoryResponse,
    summary="某个会话的历史消息（切换会话回显）",
)
async def get_messages(thread_id: str) -> HistoryResponse:
    return HistoryResponse(messages=await ChatService.get_history(thread_id))


@router.delete("/sessions/{thread_id}", summary="删除单个会话（清单 + 对话历史）")
async def delete_session(thread_id: str) -> dict[str, bool]:
    SessionStore.delete(thread_id)
    await ChatService.delete_session(thread_id)
    return {"ok": True}


async def _stream(thread_id: str, payload: ChatStreamRequest) -> AsyncIterator[bytes]:
    """把 service 的语义事件编排成 AI SDK 的 UI Message Stream 帧。

    块的规则：文本与推理是两条独立的 start/delta/end 序列，同一时刻只有一个块打开。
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
        yield _frame({"type": "start", "messageId": message_id})
        yield _frame({"type": "start-step"})

        async for event in ChatService.stream_chat(thread_id, payload):
            kind = event["type"]
            if kind == "done":
                usage = event.get("usage")
                continue

            next_block = "reasoning" if kind == "reasoning-delta" else "text"
            if block != next_block:
                if block is not None:
                    yield _frame({"type": f"{block}-end", "id": block_id(block)})
                yield _frame({"type": f"{next_block}-start", "id": block_id(next_block)})
                block = next_block

            yield _frame(
                {
                    "type": f"{next_block}-delta",
                    "id": block_id(next_block),
                    "delta": event["delta"],
                }
            )

        if block is not None:
            yield _frame({"type": f"{block}-end", "id": block_id(block)})

        yield _frame({"type": "finish-step"})
        finish: dict[str, Any] = {"type": "finish", "finishReason": "stop"}
        if usage:
            finish["messageMetadata"] = {"usage": usage}
        yield _frame(finish)
        yield DONE_FRAME

    except Exception as exc:  # noqa: BLE001 —— 任何异常都要变成 error 帧
        logger.exception("chat-stream 失败 thread_id=%s", thread_id)
        detail = f"对话失败：{exc}" if settings.is_dev else "对话失败，请稍后重试"
        yield _frame({"type": "error", "errorText": detail})
        yield DONE_FRAME


@router.post("/chat-stream/{thread_id}", summary="流式对话（AI SDK UI Message Stream）")
async def chat_stream(thread_id: str, payload: ChatStreamRequest) -> StreamingResponse:
    # 先解析一次：内容为空直接 400（全局异常处理），而不是先开流再发 error 帧
    text, _images = extract_user_message(payload.messages)

    # 会话清单在开流前写入：新会话用首句当标题；纯图片消息兜底成「[图片]」。
    # 已有会话传空标题，只刷新 updated_at（SessionStore.upsert 会保留旧标题）。
    title = ""
    if not SessionStore.has(thread_id):
        title = make_title(text) if text.strip() else "[图片]"
    SessionStore.upsert(thread_id, title)

    return StreamingResponse(
        _stream(thread_id, payload),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            # 关掉 nginx 缓冲：否则流式内容会被攒住，前端看起来像「一次性吐完」
            "X-Accel-Buffering": "no",
            **AI_SDK_STREAM_HEADERS,
        },
    )
