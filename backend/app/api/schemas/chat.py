"""聊天域的数据契约。

前端契约类型**不手写**：这里定义的模型经 `backend/scripts/export_openapi.py` 导出 OpenAPI，
再由 `bun run gen:api` 生成到 `lib/api/generated/`。改这里之后必须重新生成。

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

from app.api.schemas.ui import UiPart


class SessionItem(BaseModel):
    thread_id: str
    title: str
    # 毫秒时间戳
    updated_at: int


class SessionListResponse(BaseModel):
    sessions: list[SessionItem] = Field(default_factory=list)


class TokenUsage(BaseModel):
    """一轮对话消耗的 token 总数。

    只保留 `total_tokens` 一个数：`usage_metadata` 里还有 input/output 以及
    `input_token_details`（缓存命中）、`output_token_details`（推理 token）等细分，
    但字段随供应商变化，写进契约就是给前端一个不保证兑现的承诺；
    而且多步 agent 一轮有多次模型调用，input/output 累加会重复计（后一轮的输入
    已包含前一轮输出），只有 total 对「这轮烧了多少」有直观意义。
    """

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
    # 本轮产生的 A2UI 组件（工具的结构化产物），按发生顺序。
    # 从 checkpoint 里的 ToolMessage.artifact 还原，所以刷新后卡片不会丢；
    # 每项带工具调用 id，前端当列表 key 用。
    ui: list[UiPart] = Field(default_factory=list)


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
