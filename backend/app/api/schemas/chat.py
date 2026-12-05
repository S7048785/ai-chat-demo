"""聊天域的数据契约。

前端 `features/chat/types.ts` 手写的类型与这里一一对应，**改一侧必须同步另一侧**。

几个约定：
- 前端只发「最后一条用户消息」（text + 已上传的图片 url），历史由 checkpointer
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


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    # 图片公网 url（OSS），按出现顺序
    images: list[str] = Field(default_factory=list)
    # 思考链纯文本，空串表示没有（关闭 enable_thinking 时）
    reasoning: str = ""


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


class UIMessagePart(BaseModel):
    """AI SDK 的消息 part：类型太多（text / file / reasoning / tool…），
    只强制校验 `type`，其余字段用 model_extra 取，避免跟着协议演进频繁改模型。"""

    model_config = ConfigDict(extra="allow")

    type: str


class UIMessage(BaseModel):
    """AI SDK 的 UIMessage。extra=allow：前端还带 metadata 等字段，这里不关心。"""

    model_config = ConfigDict(extra="allow")

    id: str = ""
    role: Literal["user", "assistant", "system"] = "user"
    parts: list[UIMessagePart] = Field(default_factory=list)


class ChatStreamRequest(BaseModel):
    """POST /api/ai/chat-stream/{thread_id} 的请求体。

    前端用 `useChat`，默认发 `{id, messages, trigger, messageId}`，我们只取 messages，
    另外带上本轮的 thinking / search。**只发最后一条 user 消息**：
    历史由 checkpointer 按 thread_id 维护，发全量会让 LangGraph 重复累积。
    """

    messages: list[UIMessage] = Field(min_length=1)
    # 本轮是否开启深度思考 / 联网搜索，默认都开（思考链要有数据就必须开）
    thinking: bool = True
    search: bool = True


class OssUploadResponse(BaseModel):
    url: str
    key: str
