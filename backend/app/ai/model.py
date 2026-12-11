"""模型实例工厂。

**固定配置，不许擅自改**（见 docs/agents/hard-rules.md 第三节 / docs/ai-model-rules.md）：
- 模型 `deepseek-v4.1-flash-1017`
- 端点阿里百炼 OpenAI 兼容 `https://maas.qianwenaiapi.com/compatible-mode/v1`
- key 走 `DASHSCOPE_API_KEY`

用 ChatDeepSeek 而不是 ChatOpenAI：ChatDeepSeek 会把 `delta.reasoning_content`
放进 `additional_kwargs["reasoning_content"]`，并且打上 `model_provider="deepseek"` 标签；
ChatOpenAI 硬编码 "openai"，思考内容在链上取不到（TS 时期踩过，见 docs/ai-reasoning.md）。
"""

from langchain_deepseek import ChatDeepSeek

from app.core.config import settings
from app.exceptions import AppError


def build_chat_model() -> ChatDeepSeek:
    if not settings.dashscope_api_key:
        raise AppError(
            "缺少 DASHSCOPE_API_KEY，无法初始化模型",
            status_code=500,
            code="missing_config",
        )

    return ChatDeepSeek(
        model=settings.chat_model,
        api_key=settings.dashscope_api_key,
        api_base=settings.dashscope_base_url,
        streaming=True,
        # 基线给「都开」：middleware 每轮按 context 覆盖，这里只是覆盖失效时的兜底。
        # 不要改成 false —— 思考链会直接没数据，联网也会静默关掉。
        extra_body={
            "enable_thinking": False,
            "enable_search": False,
        },
    )
