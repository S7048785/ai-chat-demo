"""聊天域的数据契约。

前端 `features/chat/types.ts` 手写的类型与这里一一对应，**改一侧必须同步另一侧**。

几个约定：
- 流式对话的请求体是 `ChatStreamRequest`：只有本轮这一条消息 + 两个开关，
  不再套 UIMessage 那种 parts 结构——协议是我们自己定的（见 `app/ai/stream.py`）。
- 业务侧只发「最后一条用户消息」（text + 已上传的图片 url），历史由 checkpointer
  按 thread_id 维护。不要改成发全量：LangGraph 的 messages reducer 会把每条都当
  新消息追加，历史会重复累积。
- 图片是 OSS 公网 url，不是 base64。
- 沿用旧实现的字段命名，前端调用点不用改（batch-delete 的 `threadIds` 靠 alias 承接）。
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SessionItem(BaseModel):
    thread_id: str
    title: str
    # 毫秒时间戳
    updated_at: int


class SessionListResponse(BaseModel):
    sessions: list[SessionItem] = Field(default_factory=list)


class TokenUsage(BaseModel):
    """一次模型调用消耗的 token。

    只保留三个总数：LangChain 的 `usage_metadata` 还有 `input_token_details`
    （缓存命中）和 `output_token_details`（推理 token）两组细分，但字段随供应商
    变化（DeepSeek 只给 cache_read / reasoning，OpenAI 还给 audio），写进契约就是
    给前端一个不保证兑现的承诺。展示用不到就先不搬。
    """

    input_tokens: int
    output_tokens: int
    total_tokens: int


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    # 图片公网 url（OSS），按出现顺序
    images: list[str] = Field(default_factory=list)
    # 思考链纯文本，空串表示没有（关闭 enable_thinking 时）
    reasoning: str = ""
    # 本轮 token 用量；旧消息（或模型没回 usage）时为空
    usage: TokenUsage | None = None


class HistoryResponse(BaseModel):
    messages: list[HistoryMessage] = Field(default_factory=list)


class BatchDeleteRequest(BaseModel):
    """POST /api/ai/sessions/batch-delete 的请求体。

    前端发 camelCase 的 threadIds；内部统一 snake_case，靠 alias 承接。
    """

    model_config = ConfigDict(populate_by_name=True)

    thread_ids: list[str] = Field(alias="threadIds", min_length=1)


class BatchDeleteResponse(BaseModel):
    ok: bool = True
    deleted: int


class ChatStreamRequest(BaseModel):
    """POST /api/ai/chat-stream/{thread_id} 的请求体。

    都是"本轮"的纯数据：**只发这一条用户消息**，历史由 checkpointer 按 thread_id
    续上（发全量会让 LangGraph 的 messages reducer 把历史重复追加）。
    图片是 OSS 公网 url，不是 base64。
    """

    text: str = ""
    images: list[str] = Field(default_factory=list)
    # 本轮是否开启深度思考 / 联网搜索，默认都开（思考链要有数据就必须开）
    thinking: bool = True
    search: bool = True


class OssUploadResponse(BaseModel):
    url: str
    key: str
