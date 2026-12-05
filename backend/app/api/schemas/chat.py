"""聊天域的数据契约。

**业务实现暂未开发**（路由 / service / agent 都还没写），这里先把前后端共用的结构定下来。
前端 `features/chat/types.ts` 手写的类型与这里一一对应，改一处必须同步改另一处。

沿用旧实现的字段命名（snake_case + 个别 camelCase 别名），前端调用点不用改。
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SessionItem(BaseModel):
    thread_id: str
    title: str
    # 毫秒时间戳，与旧更好-sqlite3 实现保持一致
    updated_at: int


class SessionListResponse(BaseModel):
    sessions: list[SessionItem] = Field(default_factory=list)


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    # 图片公网 url（OSS）
    images: list[str] = Field(default_factory=list)
    # 思考链纯文本，空串表示没有
    reasoning: str = ""


class HistoryResponse(BaseModel):
    messages: list[HistoryMessage] = Field(default_factory=list)


class BatchDeleteRequest(BaseModel):
    """POST /api/ai/sessions/batch-delete 的请求体。

    前端发的是 camelCase 的 threadIds；内部统一用 snake_case，靠 alias 承接。
    """

    model_config = ConfigDict(populate_by_name=True)

    thread_ids: list[str] = Field(alias="threadIds", min_length=1)


class BatchDeleteResponse(BaseModel):
    ok: bool = True
    deleted: int


class UIMessagePart(BaseModel):
    """AI SDK 的消息 part：类型太多，只校验 type，其余字段原样透传。"""

    model_config = ConfigDict(extra="allow")

    type: str


class UIMessage(BaseModel):
    """AI SDK 的 UIMessage。

    契约（沿用旧实现，别改成发全量）：前端只放最后一条 user 消息，
    历史由后端按 thread_id 维护。
    """

    model_config = ConfigDict(extra="allow")

    id: str
    role: Literal["user", "assistant", "system"]
    parts: list[UIMessagePart]


class ChatStreamRequest(BaseModel):
    messages: list[UIMessage] = Field(min_length=1)
    # 本轮是否开启深度思考 / 联网搜索，默认都开（与旧实现一致）
    thinking: bool = True
    search: bool = True


class ChatRequest(BaseModel):
    """POST /api/ai/chat/{threadId} 的请求体：非流式图文对话。"""

    text: str = Field(min_length=1)
    img_url: str | None = None


class OssUploadResponse(BaseModel):
    url: str
    key: str
