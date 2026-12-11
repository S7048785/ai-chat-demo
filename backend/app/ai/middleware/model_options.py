"""按请求上下文动态改模型参数的 agent middleware。

管两个开关，都是 OpenAI 兼容端点的请求体顶层参数：

- `enable_thinking` 深度思考：开启后先推理再回答，延迟多约 40%，但思考链有数据。
- `enable_search`   联网搜索：开启后平台会注入检索资料，`prompt_tokens` 从约 49
  涨到约 7000，回答带 [n] 引用。

**为什么用 `model_settings` 而不是 `model_copy`**：
langchain Python 把「本次调用的模型参数」做成了一等通道 —— `ModelRequest.model_settings`，
`_get_bound_model` 会把它展开进 `bind` / `bind_tools`，最终合并进请求体。
所以不必每轮拷一个新模型实例。旧的 `model_copy(update={"extra_body": ...})` 写法是从
langchain.js 时期带过来的：JS 没有这个口子，`bind` 的参数会被当成 payload 顶层字段，
只能靠造新实例绕过去。Python 不需要绕（已实测 `bind_tools(**model_settings)` 的
kwargs 会正确带上 `extra_body`，最终落到请求体的 `extra_body` 上）。

**注意 `model_settings` 是整体替换 `extra_body`**（和 `bind` 一样），所以合并必须自己做 ——
以后再加第三个透传参数时，不能只传新键，否则会把旧键丢掉。

前提：agent 必须用 `context_schema=ModelOptions` 创建，否则 `runtime.context` 是 None。
"""

from collections.abc import Awaitable, Callable

from langchain.agents.middleware import AgentMiddleware
from langchain.agents.middleware.types import (
    AgentState,
    ExtendedModelResponse,
    ModelRequest,
    ModelResponse,
)
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage

from app.ai.middleware.context import ModelOptions


def merge_extra_body(model: BaseChatModel, *, thinking: bool, search: bool) -> dict[str, object]:
    """把两个开关合并进模型已有的 `extra_body`。

    `extra_body` 只在具体模型类（ChatDeepSeek / ChatOpenAI）上声明，`BaseChatModel` 没有，
    所以先按 object 取、再 isinstance 窄化成 dict —— 不写 Any。
    """
    raw_extra = getattr(model, "extra_body", None)
    extra: dict[str, object] = dict(raw_extra) if isinstance(raw_extra, dict) else {}
    extra["enable_thinking"] = thinking
    extra["enable_search"] = search
    return extra


class ModelOptionsMiddleware(AgentMiddleware[AgentState[object], ModelOptions, object]):
    """把 context 里的 thinking / search 覆盖到本轮模型请求的 extra_body。"""

    async def awrap_model_call(
        self,
        request: ModelRequest[ModelOptions],
        handler: Callable[[ModelRequest[ModelOptions]], Awaitable[ModelResponse[object]]],
    ) -> ModelResponse[object] | AIMessage | ExtendedModelResponse[object]:
        context: ModelOptions | None = request.runtime.context
        thinking = True if context is None else bool(context.get("thinking", True))
        search = True if context is None else bool(context.get("search", True))

        next_request = request.override(
            # 保留其它 model_settings（以后可能有人往里塞 temperature 之类），只覆盖 extra_body
            model_settings={
                **request.model_settings,
                "extra_body": merge_extra_body(request.model, thinking=thinking, search=search),
            }
        )
        return await handler(next_request)
