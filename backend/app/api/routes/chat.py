"""聊天相关路由：会话清单、历史、删除、SSE 流式对话。

路由层只做：接请求 → Pydantic 校验 → 调 service → 组装响应。
业务逻辑全在 services/chat.py 与 services/session_store.py。
"""

import json
import logging
from collections.abc import AsyncIterator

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
from app.services.chat import ChatService, make_title
from app.services.session_store import SessionStore

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["chat"])


def _sse_frame(event: dict) -> bytes:
    """一条 SSE 帧：`data: {json}` + 空行。前端按空行切分。"""
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n".encode()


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
    """把 service 的事件字典编码成 SSE。

    流一旦开始，HTTP 状态码就已经是 200，错误只能作为 `error` 事件下发，
    所以这里必须自己接住异常，不能让 asyncio 把连接直接掐断（前端看到的是网络错误）。
    """
    try:
        async for event in ChatService.stream_chat(thread_id, payload):
            yield _sse_frame(event)
    except Exception as exc:  # noqa: BLE001 —— 任何异常都要变成 error 事件
        logger.exception("chat-stream 失败 thread_id=%s", thread_id)
        detail = f"对话失败：{exc}" if settings.is_dev else "对话失败，请稍后重试"
        yield _sse_frame({"type": "error", "detail": detail})


@router.post("/chat-stream/{thread_id}", summary="流式对话（SSE）")
async def chat_stream(thread_id: str, payload: ChatStreamRequest) -> StreamingResponse:
    # 会话清单在开流前写入：新会话用首句当标题；纯图片消息兜底成「[图片]」。
    # 已有会话传空标题，只刷新 updated_at（SessionStore.upsert 会保留旧标题）。
    title = ""
    if not SessionStore.has(thread_id):
        title = make_title(payload.text) if payload.text.strip() else "[图片]"
    SessionStore.upsert(thread_id, title)

    return StreamingResponse(
        _stream(thread_id, payload),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            # 关掉 nginx 缓冲：否则流式内容会被攒住，前端看起来像「一次性吐完」
            "X-Accel-Buffering": "no",
        },
    )
