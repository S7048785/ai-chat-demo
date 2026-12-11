"""聊天业务层：agent 调用、流式事件、历史读写。

不 import FastAPI 的 Request/Response —— HTTP 细节（状态码、SSE 帧）属于路由层；
协议本身也不在这里定义：事件模型在 `app/ai/events/`，SSE 编码在
`app/ai/stream.py`。这里只产出**事件对象**，不关心它们最后长成什么 JSON。
"""

import logging
import re
from collections.abc import AsyncIterator
from typing import Literal, cast

from langchain.agents.middleware.types import InputAgentState
from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    ToolMessage,
    UsageMetadata,
)
from langchain_core.runnables import RunnableConfig

from app.ai.agent import AgentFactory, AgentGraph
from app.ai.checkpointer import CheckpointerService
from app.ai.events import (
    DoneEvent,
    ReasoningDeltaEvent,
    StreamEvent,
    TextDeltaEvent,
    UiRenderEvent,
    parse_ui_props,
)
from app.ai.middleware.context import ModelOptions
from app.api.schemas.chat import HistoryMessage, TokenUsage
from app.api.schemas.ui import UiPart

logger = logging.getLogger(__name__)

# 会话标题长度上限：与旧实现一致（30 字符 + 省略号）
TITLE_MAX = 30

# LangChain 消息内容的真实形态：纯文本是 str；多模态 / 新式块是 list（元素可为 str 或 dict）。
# 与 `BaseMessage.content` 的注解对齐 —— 入参精确，函数体内的 isinstance 才负责窄化。
type MessageContent = str | list[str | dict[str, object]]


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

    blocks: list[str | dict[str, object]] = []
    if text:
        blocks.append({"type": "text", "text": text})
    for url in images:
        blocks.append({"type": "image_url", "image_url": {"url": url}})
    return HumanMessage(content=blocks)


def _extract_text(content: MessageContent) -> str:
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


def _extract_images(content: MessageContent) -> list[str]:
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


def _to_token_usage(raw: UsageMetadata | None) -> TokenUsage | None:
    """LangChain 的 `usage_metadata` → 契约里的 `TokenUsage`。

    只取 `total_tokens`，丢弃 input/output（见 `TokenUsage` 的注释）。
    缺键按 0 处理：某些端点流式下只回 total，缺一个也别让整轮对话崩掉。
    """
    if not isinstance(raw, dict) or not raw:
        return None
    return TokenUsage(total_tokens=int(raw.get("total_tokens") or 0))


def _extract_reasoning(message: BaseMessage) -> str:
    """思考链文本：优先 additional_kwargs.reasoning_content（ChatDeepSeek 的落点）。"""
    reasoning = message.additional_kwargs.get("reasoning_content")
    if isinstance(reasoning, str):
        return reasoning
    return ""


# 多 stream_mode 下 `astream` 的返回注解是 `dict[str, Any] | Any`，直接解包会被当成
# 「解包 dict 的键」（得到 str）。运行时确定是 `(mode, payload)` 二元组，这里把元素类型钉住。
type ChatStreamPart = tuple[str, tuple[BaseMessage, dict[str, object]] | UiRenderEvent]


def _chat_stream(
    agent: AgentGraph,
    inputs: InputAgentState,
    config: RunnableConfig,
    *,
    context: ModelOptions,
) -> AsyncIterator[ChatStreamPart]:
    """收窄 astream 的返回类型，让下游拿到确定的 `(mode, payload)`。

    `cast` 而不是忽略：langgraph 的重载在多模式下确实丢信息，但运行时形状是确定的，
    钉住它比让 Any 流进业务逻辑好。
    """
    return cast(
        "AsyncIterator[ChatStreamPart]",
        agent.astream(
            inputs,
            config,
            context=context,
            # messages：模型 token 增量；custom：中间件写的 UI 事件（见 UiRenderMiddleware）
            stream_mode=["messages", "custom"],
        ),
    )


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
        config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
        # 两个契约对象显式标注：list 不变性 + TypedDict 在重载解析时不会自动推断，
        # 直接塞字面量会匹配不到 astream 的重载
        inputs: InputAgentState = {"messages": [human]}
        context: ModelOptions = {"thinking": thinking, "search": search}

        # 用量按「次」累加：一轮 agent 循环可能触发多次模型调用（工具轮 + 最终答案），
        # 每次调用只有最后一个 chunk 带 usage_metadata，逐次累加才是整轮消耗，
        # 与 get_history 的累加口径一致（此前只保留最后一次调用的值，两条路径会对不上）。
        # 前提：OpenAI 兼容端点流式下每次调用只回一份 usage（最后一个 chunk）。
        total_tokens = 0
        has_usage = False

        async for _mode, payload in _chat_stream(agent, inputs, config, context=context):
            # custom 流里只会有 UiRenderEvent（UiRenderMiddleware 写的）；
            # 其余都是 messages 流的 (message_chunk, metadata)

            if isinstance(payload, UiRenderEvent):
                yield payload
                continue

            chunk, _metadata = payload
            
            # 只要模型输出的 chunk；工具/其他节点的消息不走这两个通道
            if not isinstance(chunk, AIMessageChunk):
                continue

            reasoning = _extract_reasoning(chunk)
            if reasoning:
                yield ReasoningDeltaEvent(delta=reasoning)

            text = _extract_text(chunk.content)
            if text:
                yield TextDeltaEvent(delta=text)

            # 用量只在每次调用的最后一块有值，跨调用累加
            if chunk.usage_metadata:
                total_tokens += int(chunk.usage_metadata.get("total_tokens") or 0)
                has_usage = True

        yield DoneEvent(usage=TokenUsage(total_tokens=total_tokens) if has_usage else None)

    @staticmethod
    async def get_history(thread_id: str) -> list[HistoryMessage]:
        """读最新 checkpoint 的消息，转成前端可渲染的结构。

        取的是聚合后的整条 AIMessage：文本在 content，思考在
        additional_kwargs.reasoning_content，图片在 content blocks。

        UI 卡片从 `ToolMessage.artifact` 还原：工具产物在 checkpoint 里存着，
        所以刷新页面后卡片不会丢。artifacts 归属**紧随其后的那条 assistant 消息** ——
        时序是 `AIMessage(tool_calls)` → `ToolMessage` → `AIMessage(回答)`，
        卡片属于「回答」这一轮，而不是发起调用的那条空消息。
        """
        saver = CheckpointerService.get()
        config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
        tup = await saver.aget_tuple(config)
        if tup is None:
            return []

        raw_messages = (tup.checkpoint or {}).get("channel_values", {}).get("messages", []) or []

        history: list[HistoryMessage] = []
        # 已产生、但还没归属到 assistant 消息的组件
        pending_ui: list[UiPart] = []
        # 本轮（从最近一条 user 消息算起）已累加的 total_tokens。
        # 一条 user 触发的 agent 循环可能有多次模型调用，每次都有自己的 usage，
        # 但用户只想看「这一轮总共花了多少」，所以把 total 累加、只在最终答案上显示。
        turn_total = 0

        for message in raw_messages:
            if isinstance(message, ToolMessage):
                props = parse_ui_props(message.artifact)
                if props is not None:
                    # id 与实时流用同一个来源（工具调用 id），前端两种路径拿到的 key 一致
                    pending_ui.append(UiPart(id=message.tool_call_id or message.id or "ui", props=props))
                continue

            role: Literal["user", "assistant"]
            if isinstance(message, HumanMessage):
                role = "user"
                # 新的一轮开始：重置本轮累加
                turn_total = 0
            elif isinstance(message, AIMessage):
                role = "assistant"
            else:
                # system 消息不回显
                continue

            content = _extract_text(message.content)
            reasoning = _extract_reasoning(message)
            images = _extract_images(message.content)

            # 这条 assistant 是否带工具调用：带的话是「我查一下」这种过渡句，
            # 它的 total 也要计入本轮，但不在它自己身上显示 usage
            has_tool_calls = bool(getattr(message, "tool_calls", None)) if isinstance(message, AIMessage) else False

            # usage_metadata 只在 AIMessage 上声明（BaseMessage 没有），所以显式判断
            raw_usage = _to_token_usage(message.usage_metadata) if isinstance(message, AIMessage) else None

            # 只带 tool_calls、没有任何展示内容的 assistant 消息不回显，
            # 否则每次工具调用都会多出一个空气泡；但它的 total 要计入本轮
            if role == "assistant" and not content and not reasoning and not images:
                if raw_usage:
                    turn_total += raw_usage.total_tokens
                continue

            # 每条 assistant 的 total 都累加进本轮
            usage: TokenUsage | None = None
            if role == "assistant" and raw_usage:
                turn_total += raw_usage.total_tokens
                if has_tool_calls:
                    # 过渡句：不显示 usage，total 等最终答案一起报
                    usage = None
                else:
                    # 最终答案：total 是本轮累加值
                    usage = TokenUsage(total_tokens=turn_total)

            history.append(
                HistoryMessage(
                    role=role,
                    content=content,
                    images=images,
                    reasoning=reasoning,
                    usage=usage,
                    ui=pending_ui if role == "assistant" else [],
                )
            )
            if role == "assistant":
                pending_ui = []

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
