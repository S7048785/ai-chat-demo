"""agent 的 per-invocation 上下文契约。

单独成文件是因为它被多处共用：`create_agent(context_schema=...)`、`ModelOptionsMiddleware`
（读它）、`UiRenderMiddleware`（只为泛型参数引用它）、`services/chat.py`（构造它）。
放在任何一个中间件文件里都会让另一个中间件反向依赖，所以提到这里。
"""

from typing import TypedDict


class ModelOptions(TypedDict):
    """只读元数据：不落 state、不进 checkpoint。"""

    thinking: bool
    search: bool
