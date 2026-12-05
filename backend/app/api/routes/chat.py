"""聊天相关路由：会话清单、历史、删除、流式对话。

流式对话的响应格式是 **AI SDK 的 UI Message Stream 协议**，
帧的编排在 `app/ai/stream.py`；这里只负责把 service 的事件流接给编码器、
补上响应头。协议文档：https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol
"""

import logging

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.ai.stream import AI_SDK_STREAM_HEADERS, encode_ui_message_stream
from app.api.schemas.chat import (
    BatchDeleteRequest,
    BatchDeleteResponse,
    ChatStreamRequest,
    HistoryResponse,
    SessionListResponse,
)
from app.services.chat import ChatService, extract_user_message, make_title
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
        encode_ui_message_stream(
            ChatService.stream_chat(thread_id, payload),
            label=f"chat-stream {thread_id}",
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            # 关掉 nginx 缓冲：否则流式内容会被攒住，前端看起来像「一次性吐完」
            "X-Accel-Buffering": "no",
            **AI_SDK_STREAM_HEADERS,
        },
    )
