"""聊天相关路由：会话清单、历史、删除、流式对话。

流式对话的响应是 **SSE + 极简 JSON 事件**（`reasoning-delta` / `text-delta` /
`done` / `error`），帧的编排在 `app/ai/stream.py`；这里只负责把 service 的事件流
接给编码器、补响应头。
"""

import logging

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.ai.stream import STREAM_HEADERS, encode_stream
from app.api.schemas.chat import (
    BatchDeleteRequest,
    BatchDeleteResponse,
    ChatStreamRequest,
    HistoryResponse,
    SessionListResponse,
)
from app.exceptions import AppError
from app.services.chat import ChatService, make_title
from app.services.session_store import SessionStore

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["chat"])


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


@router.post(
    "/chat-stream/{thread_id}",
    summary="流式对话（SSE + 极简 JSON 事件）",
    # 不进 OpenAPI：响应是 SSE 事件流，写成 JSON 契约会让前端生成器
    # （Hey API）产出一个不能用的调用。消费方是前端手写的 stream-chat.ts。
    include_in_schema=False,
)
async def chat_stream(thread_id: str, payload: ChatStreamRequest) -> StreamingResponse:
    """只把本轮这一条用户消息喂给 agent，历史由 checkpointer 按 thread_id 续上。"""
    thread_id = thread_id.strip()
    if not thread_id:
        raise AppError("thread_id 不能为空", status_code=400, code="bad_request")

    text = payload.text
    if not text.strip() and not payload.images:
        raise AppError("text 与 images 不能同时为空", status_code=400, code="bad_request")

    # 会话清单在开流前写入：新会话用首句当标题；纯图片消息兜底成「[图片]」。
    # 已有会话传空标题，只刷新 updated_at（SessionStore.upsert 会保留旧标题）。
    title = ""
    if not SessionStore.has(thread_id):
        title = make_title(text) if text.strip() else "[图片]"
    SessionStore.upsert(thread_id, title)

    return StreamingResponse(
        encode_stream(
            ChatService.stream_chat(
                thread_id,
                text=text,
                images=payload.images,
                thinking=payload.thinking,
                search=payload.search,
            ),
            label=f"chat-stream {thread_id}",
        ),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )
