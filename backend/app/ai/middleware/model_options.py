"""按请求上下文动态改模型参数的 agent middleware。

管两个开关，都是 OpenAI 兼容端点的请求体顶层参数：

- `enable_thinking` 深度思考：开启后先推理再回答，延迟多约 40%，但思考链有数据。
- `enable_search`   联网搜索：开启后平台会注入检索资料，`prompt_tokens` 从约 49
  涨到约 7000，回答带 [n] 引用。

为什么用 model_copy 而不是 model.bind：
`bind(...)` 的参数会作为 invoke 的 kwargs 传给 ChatDeepSeek 的 `_generate`，
`extra_body` 这类「构造期参数」在 kwargs 里会被当成一个顶层字段塞进 payload，
变成 `{"extra_body": {...}}` 而不是展开到请求体顶层 —— 端点不认。
`model_copy(update={"extra_body": ...})` 走的是构造参数路径，会正确展开。
而且它返回新实例，不改动机型本身，并发请求互不串味。

前提：agent 必须用 `context_schema=ModelOptions` 创建，否则 runtime.context 是 None。
"""

from typing import Any, TypedDict

from langchain.agents.middleware import AgentMiddleware
from langchain.agents.middleware.types import ModelRequest
from langchain_core.language_models import BaseChatModel


class ModelOptions(TypedDict):
    """per-invocation 的只读元数据：不落 state、不进 checkpoint。"""

    thinking: bool
    search: bool


class ModelOptionsMiddleware(AgentMiddleware):
    """把 context 里的 thinking / search 覆盖到本轮模型请求的 extra_body。"""

    def _model_with_options(
        self, model: BaseChatModel, *, thinking: bool, search: bool
    ) -> BaseChatModel:
        # 保留已有 extra_body（比如以后要加别的透传参数），只覆盖这两个开关
        extra: dict[str, Any] = dict(getattr(model, "extra_body", None) or {})
        extra["enable_thinking"] = thinking
        extra["enable_search"] = search
        return model.model_copy(update={"extra_body": extra})

    async def awrap_model_call(self, request: ModelRequest, handler: Any) -> Any:
        context = request.runtime.context or {}
        thinking = bool(context.get("thinking", True))
        search = bool(context.get("search", True))

        next_request = request.override(
            model=self._model_with_options(request.model, thinking=thinking, search=search)
        )
        return await handler(next_request)
