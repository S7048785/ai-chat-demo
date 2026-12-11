"""A2UI 渲染事件：把工具返回的结构化数据交给前端渲染成组件。

和 `chat.py` 里那三个事件的区别：那些是「文本流」，这个是「组件流」——
`payload.component` 决定前端用哪个渲染器，其余字段就是该渲染器的 props。

契约：

- payload 的形状由 `app/api/schemas/ui.py` 的 `UiProps` 定义。它同时被 `HistoryMessage.ui`
  引用，所以会进 OpenAPI —— 前端从生成物里拿类型，不用手抄一份。
- 事件本身不进 OpenAPI（SSE 无法用 JSON 契约表达），但 payload 是同一个模型，
  前端只要在 `parseEvent` 里写一层守卫，字段类型仍然来自生成物。
- `parse_ui_props` 是 payload 的**唯一**校验入口：实时流（中间件）和历史回放
  （`get_history`）都走它，避免两处解析逻辑漂移。
"""

from typing import Literal

from pydantic import TypeAdapter, ValidationError

from app.ai.events.base import BaseStreamEvent
from app.api.schemas.ui import UiProps

# 判别联合的校验器：构造一次复用，别在每次工具调用里重建
_UI_PROPS = TypeAdapter(UiProps)


class UiRenderEvent(BaseStreamEvent):
    """请求前端渲染一个组件。

    - `id`：工具调用 id，同一轮内唯一、刷新后不变，前端拿它当列表 key
      （用数组下标会在流式重排时让 React 把状态错位到相邻卡片上）；
    - `payload.component`：判别字段，决定用哪个渲染器。
    """

    type: Literal["ui-render"] = "ui-render"
    id: str
    payload: UiProps


def parse_ui_props(artifact: object) -> UiProps | None:
    """工具产物 → 组件 props；不是合法 payload 就返回 None（调用方静默跳过）。

    **入参可能是两种形态，这不是我们的选择，是 langgraph 的序列化行为**：

    - 实时（工具刚执行完，还没落盘）：工具返回的 pydantic 模型实例；
    - 历史（从 checkpoint 读）：同一个字段已经被序列化成 dict。

    `TypeAdapter.validate_python` 两种都收（模型实例走同一类型的校验会原样返回），
    所以这里不需要 isinstance 分支 —— 少一层判断就少一处会漂的地方。
    """
    try:
        return _UI_PROPS.validate_python(artifact)
    except ValidationError:
        return None
