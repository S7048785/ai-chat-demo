"""A2UI 组件的 props 契约。

放在 `api/schemas/` 而不是 `ai/` 下，是因为它**必须进 OpenAPI**：
`HistoryMessage.ui` 引用它，前端 `bun run gen:api` 就能拿到生成的 TS 类型，
不必为 UI 单独维护一套 schema 同步机制。这也是前后端类型统一的唯一来源。

约定：

- 每个组件的 props 自带 `component` 字面量作为**判别字段**，前端 `switch` 它选渲染器；
  不要在外面再挂一个 `component` 字段，两处写法会漂移。
- 加一个组件 = 加一个 props 模型 + 往 `UiProps` 联合里加成员 + 前端加渲染器，三处同改。
- 字段一律 snake_case（与 `HistoryMessage` 其余字段一致，前端不做命名转换）。
- 新增字段必须有默认值或可空：payload 会随 checkpoint 一起持久化，
  新前端要能读旧数据。
"""

from typing import Annotated, Literal

from pydantic import BaseModel, Field


class SolarDate(BaseModel):
    """公历。`formatted` 用 `YYYY/MM/DD`，月日补零。"""

    year: int
    month: int
    day: int
    formatted: str


class LunarDate(BaseModel):
    """农历。

    `month` 取绝对值（闰月不改变数字），闰月信息只体现在 `formatted` 的「闰」字上 ——
    与 lunar_python 用负数表示闰月的约定解耦，前端不必知道这个负数约定。
    """

    year: int
    month: int
    day: int
    formatted: str


class DateCardProps(BaseModel):
    """日期卡片（`date-card`）：公历 + 农历并排展示。"""

    # 判别字段不给默认值：给了默认，OpenAPI 里就变成可选（`component?: 'date-card'`），
    # 前端没法用它做可判别联合。构造时显式传，等于让生产者声明自己产出哪个组件。
    component: Literal["date-card"]
    solar: SolarDate
    lunar: LunarDate


# 所有可渲染组件的 props 联合。目前只有一个成员，判别字段照样保留 ——
# 这样加第二个组件时不用改事件结构，也不用改前端 dispatch 的写法。
type UiProps = Annotated[DateCardProps, Field(discriminator="component")]


class UiPart(BaseModel):
    """一条已产生的组件：`id` + props。

    `id` 是工具调用 id（同一轮内唯一、刷新后不变），前端直接拿来当列表 key。
    不用数组下标：流式渲染时 parts 会重排，index key 会让 React 把组件状态错位到
    相邻的卡片上。
    """

    id: str
    props: UiProps
