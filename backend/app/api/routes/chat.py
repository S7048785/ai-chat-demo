"""聊天相关路由：会话清单、历史、删除、流式对话。

流式对话的请求体是 **AG-UI 的 `RunAgentInput`**，响应是 **AG-UI 事件流**（SSE），
解析与编码都在 `app/ai/agui.py`；这里只负责把 service 的事件流接给编码器、补响应头。
协议文档：https://docs.ag-ui.com/concepts/events
"""

import logging

from ag_ui.core import RunAgentInput
from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.ai.agui import encode_agui_stream, extract_user_message
from app.api.schemas.chat import (
    BatchDeleteRequest,
    BatchDeleteResponse,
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
    "/agent",
    summary="流式对话（AG-UI：请求体 RunAgentInput，响应事件流）",
    # 不进 OpenAPI：这条接口返回的是 SSE 事件流，写成 JSON 契约会误导前端
    # 生成器（Hey API 会按 json 生成一个不能用的调用）。消费方是 @ag-ui/client。
    include_in_schema=False,
)
async def agent_run(payload: RunAgentInput) -> StreamingResponse:
    """AG-UI 标准入口：`threadId` / `runId` 都在请求体里，路径不再带 thread。

    两个开关走 `forwardedProps`（AG-UI 里给「不参与状态、只透传给 agent」的参数留的位置）。
    """
    thread_id = payload.thread_id.strip()
    if not thread_id:
        raise AppError("threadId 不能为空", status_code=400, code="bad_request")

    # 先解析一次：内容为空直接 400（全局异常处理），而不是先开流再发 RUN_ERROR
    text, images = extract_user_message(payload.messages)

    forwarded = payload.forwarded_props or {}
    thinking = bool(forwarded.get("thinking", True))
    search = bool(forwarded.get("search", True))

    # 会话清单在开流前写入：新会话用首句当标题；纯图片消息兜底成「[图片]」。
    # 已有会话传空标题，只刷新 updated_at（SessionStore.upsert 会保留旧标题）。
    title = ""
    if not SessionStore.has(thread_id):
        title = make_title(text) if text.strip() else "[图片]"
    SessionStore.upsert(thread_id, title)

    return StreamingResponse(
        encode_agui_stream(
            ChatService.stream_chat(
                thread_id,
                text=text,
                images=images,
                thinking=thinking,
                search=search,
            ),
            thread_id=thread_id,
            run_id=payload.run_id,
            label=f"agent {thread_id}",
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            # 关掉 nginx 缓冲：否则流式内容会被攒住，前端看起来像「一次性吐完」
            "X-Accel-Buffering": "no",
        },
    )
