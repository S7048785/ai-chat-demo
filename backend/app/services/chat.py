"""聊天业务层：agent 调用、流式事件、历史读写。

不 import FastAPI 的 Request/Response —— HTTP 细节（SSE 编码、状态码）属于路由层。
这里只产出**事件字典**，路由层负责把它们写成 SSE 帧。

事件契约（前端 features/chat/lib/stream-chat.ts 按它解析）：
- {"type": "reasoning-delta", "delta": str}
- {"type": "text-delta",      "delta": str}
- {"type": "done",            "usage": {...} | None}
- {"type": "error",           "detail": str}   ← 由路由层在捕获异常时补发
"""

import logging
import re
from collections.abc import AsyncIterator
from typing import Any

from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage

from app.ai.agent import AgentFactory
from app.ai.checkpointer import CheckpointerService
from app.api.schemas.chat import ChatStreamRequest, HistoryMessage, UIMessage
from app.exceptions import AppError

logger = logging.getLogger(__name__)

# 会话标题长度上限：与旧实现一致（30 字符 + 省略号）
TITLE_MAX = 30


def make_title(text: str) -> str:
    """首句截断作为会话标题：压掉空白，超长截断。"""
    one_line = re.sub(r"\s+", " ", text).strip()
    return f"{one_line[:TITLE_MAX]}…" if len(one_line) > TITLE_MAX else one_line


def extract_user_message(messages: list[UIMessage]) -> tuple[str, list[str]]:
    """从 AI SDK 的 UIMessage 数组里取最后一条 user 消息的文本与图片 url。

    只认两种 part：
    - `text`  → 拼成纯文本
    - `file`  → 且 mediaType 以 `image/` 开头，取 url（OSS 公网地址，不是 base64）

    其余 part（reasoning / tool / source…）忽略——前端只会发用户输入。
    """
    last_user = next((m for m in reversed(messages) if m.role == "user"), None)
    if last_user is None:
        raise AppError("请求里没有 user 消息", status_code=400, code="bad_request")

    texts: list[str] = []
    images: list[str] = []
    for part in last_user.parts:
        extra = part.model_extra or {}
        if part.type == "text":
            text = extra.get("text")
            if isinstance(text, str):
                texts.append(text)
        elif part.type == "file":
            url = extra.get("url")
            media_type = extra.get("mediaType") or extra.get("media_type") or ""
            if (
                isinstance(url, str)
                and isinstance(media_type, str)
                and media_type.startswith("image/")
            ):
                images.append(url)

    text = "".join(texts)
    if not text.strip() and not images:
        raise AppError("text 与 images 不能同时为空", status_code=400, code="bad_request")
    return text, images


def build_human_message(text: str, images: list[str]) -> HumanMessage:
    """把「文本 + 图片 url」拼成 LangChain 的多模态 HumanMessage。

    纯文本时 content 直接给字符串（OpenAI 端点接受，checkpoint 里也更好读）；
    带图时才用 content block 数组，图片走 image_url（OSS 公网 url，不是 base64）。
    """
    if not images:
        return HumanMessage(content=text)

    blocks: list[dict[str, Any]] = []
    if text:
        blocks.append({"type": "text", "text": text})
    for url in images:
        blocks.append({"type": "image_url", "image_url": {"url": url}})
    return HumanMessage(content=blocks)


def _extract_text(content: Any) -> str:
    """从 chunk.content 抽纯文本。

    OpenAI 兼容端点的流式 content 通常是字符串；启用某些能力时会变成 block 数组，
    这里只拼 text 块，其余（图片、推理）走各自通道。
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type") in {"text", "text_delta"}:
                text = block.get("text")
                if isinstance(text, str):
                    parts.append(text)
        return "".join(parts)
    return ""


def _extract_images(content: Any) -> list[str]:
    """从历史消息的 content block 里取图片 url。

    同时兼容 OpenAI 风格（image_url.image_url.url）与 LangChain 标准块（image.url）。
    """
    if not isinstance(content, list):
        return []

    urls: list[str] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "image_url":
            inner = block.get("image_url")
            url = inner.get("url") if isinstance(inner, dict) else None
        elif block.get("type") == "image":
            url = block.get("url")
        else:
            continue
        if isinstance(url, str) and url:
            urls.append(url)
    return urls


def _extract_reasoning(message: Any) -> str:
    """思考链文本：优先 additional_kwargs.reasoning_content（ChatDeepSeek 的落点）。"""
    kwargs = getattr(message, "additional_kwargs", None) or {}
    reasoning = kwargs.get("reasoning_content")
    if isinstance(reasoning, str):
        return reasoning
    return ""


class ChatService:
    """静态方法容器。"""

    @staticmethod
    async def stream_chat(
        thread_id: str, request: ChatStreamRequest
    ) -> AsyncIterator[dict[str, Any]]:
        """流式对话：产出 reasoning-delta / text-delta / done 语义事件。

        只把最后一条用户消息喂给 agent —— 历史由 checkpointer 按 thread_id 续上。
        SSE 帧的编码（AI SDK UI Message Stream）在路由层，这里不碰协议。
        """
        agent = AgentFactory.get()
        text, images = extract_user_message(request.messages)
        human = build_human_message(text, images)

        usage: dict[str, Any] | None = None

        async for item in agent.astream(
            {"messages": [human]},
            {"configurable": {"thread_id": thread_id}},
            context={"thinking": request.thinking, "search": request.search},
            stream_mode="messages",
        ):
            # stream_mode="messages" 每项是 (message_chunk, metadata)
            chunk, _metadata = item

            # 只要模型输出的 chunk；工具/其他节点的消息不走这两个通道
            if not isinstance(chunk, AIMessageChunk):
                continue

            reasoning = _extract_reasoning(chunk)
            if reasoning:
                yield {"type": "reasoning-delta", "delta": reasoning}

            text = _extract_text(chunk.content)
            if text:
                yield {"type": "text-delta", "delta": text}

            # 用量只在最后一块有值，累计保留最后一个非空
            if getattr(chunk, "usage_metadata", None):
                usage = dict(chunk.usage_metadata)

        yield {"type": "done", "usage": usage}

    @staticmethod
    async def get_history(thread_id: str) -> list[HistoryMessage]:
        """读最新 checkpoint 的消息，转成前端可渲染的结构。

        取的是聚合后的整条 AIMessage：文本在 content，思考在
        additional_kwargs.reasoning_content，图片在 content blocks。
        """
        saver = CheckpointerService.get()
        config = {"configurable": {"thread_id": thread_id}}
        tup = await saver.aget_tuple(config)
        if tup is None:
            return []

        raw_messages = (tup.checkpoint or {}).get("channel_values", {}).get("messages", []) or []

        history: list[HistoryMessage] = []
        for message in raw_messages:
            if isinstance(message, HumanMessage):
                role = "user"
            elif isinstance(message, AIMessage):
                role = "assistant"
            else:
                # system / tool 消息不回显
                continue

            history.append(
                HistoryMessage(
                    role=role,
                    content=_extract_text(message.content),
                    images=_extract_images(message.content),
                    reasoning=_extract_reasoning(message),
                )
            )
        return history

    @staticmethod
    async def delete_session(thread_id: str) -> None:
        """清掉该会话的全部 checkpoint。"""
        await CheckpointerService.get().adelete_thread(thread_id)

    @staticmethod
    async def delete_sessions(thread_ids: list[str]) -> None:
        """批量清理：SqliteSaver 没有批量接口，串行删（批量管理用，量不大）。"""
        saver = CheckpointerService.get()
        for thread_id in thread_ids:
            await saver.adelete_thread(thread_id)
