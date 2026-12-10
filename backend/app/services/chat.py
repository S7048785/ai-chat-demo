"""聊天业务层：agent 调用、流式事件、历史读写。

不 import FastAPI 的 Request/Response —— HTTP 细节（状态码、SSE 帧）属于路由层；
协议本身也不在这里定义：事件模型在 `app/ai/events.py`，SSE 编码在
`app/ai/stream.py`。这里只产出**事件对象**，不关心它们最后长成什么 JSON。
"""

import logging
import re
from collections.abc import AsyncIterator
from typing import Any

from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage

from app.ai.agent import AgentFactory
from app.ai.checkpointer import CheckpointerService
from app.ai.events import DoneEvent, ReasoningDeltaEvent, StreamEvent, TextDeltaEvent
from app.api.schemas.chat import HistoryMessage, TokenUsage

logger = logging.getLogger(__name__)

# 会话标题长度上限：与旧实现一致（30 字符 + 省略号）
TITLE_MAX = 30


def make_title(text: str) -> str:
    """首句截断作为会话标题：压掉空白，超长截断。"""
    one_line = re.sub(r"\s+", " ", text).strip()
    return f"{one_line[:TITLE_MAX]}…" if len(one_line) > TITLE_MAX else one_line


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


def _to_token_usage(raw: Any) -> TokenUsage | None:
    """LangChain 的 `usage_metadata` → 契约里的 `TokenUsage`。

    只取三个总数，丢弃 details（供应商各不相同，见 `TokenUsage` 的注释）。
    缺键按 0 处理：某些端点流式下只回 total，缺一个也别让整轮对话崩掉。
    """
    if not isinstance(raw, dict) or not raw:
        return None
    return TokenUsage(
        input_tokens=int(raw.get("input_tokens") or 0),
        output_tokens=int(raw.get("output_tokens") or 0),
        total_tokens=int(raw.get("total_tokens") or 0),
    )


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
        thread_id: str,
        *,
        text: str,
        images: list[str],
        thinking: bool,
        search: bool,
    ) -> AsyncIterator[StreamEvent]:
        """流式对话：产出 ReasoningDelta / TextDelta / Done 事件。

        **只把本轮这一条用户消息喂给 agent** —— 历史由 checkpointer 按 thread_id 续上，
        发全量会让 LangGraph 的 messages reducer 把历史重复追加成新消息。

        入参是已解析好的纯数据（text / images / 两个开关）；事件长什么样
        （字段、序列化、SSE 帧）都不归这一层管。
        """
        agent = AgentFactory.get()
        human = build_human_message(text, images)

        usage: TokenUsage | None = None

        async for item in agent.astream(
            {"messages": [human]},
            {"configurable": {"thread_id": thread_id}},
            context={"thinking": thinking, "search": search},
            stream_mode="messages",
        ):
            # stream_mode="messages" 每项是 (message_chunk, metadata)
            chunk, _metadata = item

            # 只要模型输出的 chunk；工具/其他节点的消息不走这两个通道
            if not isinstance(chunk, AIMessageChunk):
                continue

            reasoning = _extract_reasoning(chunk)
            if reasoning:
                yield ReasoningDeltaEvent(delta=reasoning)

            text = _extract_text(chunk.content)
            if text:
                yield TextDeltaEvent(delta=text)

            # 用量只在最后一块有值，累计保留最后一个非空
            if getattr(chunk, "usage_metadata", None):
                usage = _to_token_usage(chunk.usage_metadata)

        yield DoneEvent(usage=usage)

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
                    # 只有 assistant 消息的 usage_metadata 有意义（checkpoint 里存着）
                    usage=_to_token_usage(getattr(message, "usage_metadata", None)),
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
