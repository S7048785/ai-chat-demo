"""ModelOptionsMiddleware：把 context 里的开关翻成本轮模型参数。

不碰网络：模型实例只用来读 `extra_body`，断言的是交给 handler 的 request 长什么样。
"""

import asyncio

from langchain.agents.middleware.types import ModelRequest, ModelResponse
from langchain_core.messages import AIMessage, HumanMessage
from langchain_deepseek import ChatDeepSeek
from langgraph.runtime import Runtime

from app.ai.middleware.context import ModelOptions
from app.ai.middleware.model_options import ModelOptionsMiddleware, merge_extra_body


def make_model(**extra_body: object) -> ChatDeepSeek:
    # 用字段名 model_name 而不是 alias model：pydantic 两个都收，写字段名更明确
    return ChatDeepSeek(
        model_name="deepseek-v4.1-flash",
        api_key="dummy",
        api_base="https://example.com/v1",
        extra_body=extra_body or {"enable_thinking": False, "enable_search": False},
    )


def make_request(model: ChatDeepSeek, context: ModelOptions) -> ModelRequest[ModelOptions]:
    return ModelRequest(
        model=model,
        messages=[HumanMessage(content="hi")],
        runtime=Runtime(context=context),
    )


def run(request: ModelRequest[ModelOptions]) -> ModelRequest[ModelOptions]:
    """跑一次 awrap_model_call，抓回交给 handler 的 request。"""
    captured: list[ModelRequest[ModelOptions]] = []

    async def handler(req: ModelRequest[ModelOptions]) -> ModelResponse[object]:
        captured.append(req)
        return ModelResponse(result=[AIMessage(content="ok")])

    asyncio.run(ModelOptionsMiddleware().awrap_model_call(request, handler))
    return captured[0]


def test_context_becomes_model_settings() -> None:
    request = make_request(make_model(), {"thinking": False, "search": True})

    next_request = run(request)

    assert next_request.model_settings["extra_body"] == {
        "enable_thinking": False,
        "enable_search": True,
    }


def test_model_instance_is_not_copied() -> None:
    """优化点：走 model_settings 通道，不再每轮拷一个新模型。"""
    model = make_model()

    next_request = run(make_request(model, {"thinking": True, "search": True}))

    assert next_request.model is model


def test_original_request_is_untouched() -> None:
    """override 返回新对象，原 request 不该被改（并发请求靠这个隔离）。"""
    request = make_request(make_model(), {"thinking": True, "search": True})

    run(request)

    assert request.model_settings == {}


def test_existing_extra_body_keys_survive() -> None:
    """model_settings 是整体替换 extra_body，所以合并逻辑不能只写新键。"""
    model = make_model(enable_thinking=False, enable_search=False, custom_flag="keep")

    merged = merge_extra_body(model, thinking=True, search=False)

    assert merged == {"enable_thinking": True, "enable_search": False, "custom_flag": "keep"}


def test_other_model_settings_are_preserved() -> None:
    """只覆盖 extra_body，别人塞进 model_settings 的键要留着。"""
    request = make_request(make_model(), {"thinking": True, "search": True}).override(
        model_settings={"temperature": 0.2}
    )

    next_request = run(request)

    assert next_request.model_settings["temperature"] == 0.2
    assert "extra_body" in next_request.model_settings
