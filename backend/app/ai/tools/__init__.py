"""工具注册表。

新增一个工具要做两件事：
1. 在新模块里写 `@tool` 函数；
2. 把工具加进 `ALL_TOOLS`。

**不需要**再声明「这个工具对应哪个 UI 组件」：工具的产物本身就是组件 props
（`app/api/schemas/ui.py` 的 `UiProps`），`component` 是 props 里的判别字段。
`UiRenderMiddleware` 按 payload 能不能通过 `UiProps` 校验来决定发不发 UI 事件 ——
加组件只改 schema + 前端渲染器，加工具只改这个列表，两条轴互不牵连。
"""

from langchain_core.tools import BaseTool

from app.ai.tools.date import build_today_date, get_today_date

# agent 可用的全部工具
ALL_TOOLS: list[BaseTool] = [get_today_date]

__all__ = ["ALL_TOOLS", "build_today_date", "get_today_date"]
