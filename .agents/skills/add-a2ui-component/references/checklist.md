# A2UI 组件添加清单（参照实现：date-card）

以「添加天气卡片（component=`weather-card`）」为例。组件名与 props 形状必须先与用户确认。

## 第 1 步：后端 props 契约（`backend/app/api/schemas/ui.py`）

新增 props 模型并加入 `UiProps` 判别联合：

```python
class WeatherCardProps(BaseModel):
    """天气卡片（`weather-card`）。"""
    component: Literal["weather-card"]   # 判别字段，不给默认值
    city: str
    temperature: float

type UiProps = Annotated[DateCardProps | WeatherCardProps, Field(discriminator="component")]
```

约定（来自该文件 docstring，改前先读）：

- 字段一律 **snake_case**，前端不做命名转换。
- 新增字段必须有默认值或可空——payload 随 checkpoint 持久化，新前端要能读旧数据。
- 判别字段写在 props 模型内部，不要在外面再挂一份。

## 第 2 步：后端工具（`backend/app/ai/tools/weather.py`）

```python
@tool(response_format="content_and_artifact")
def get_weather(city: str) -> tuple[str, WeatherCardProps]:
    """查询指定城市天气。（docstring 里写清触发时机，模型靠它决定何时调用）"""
    props = build_weather_card(city)
    content = f"{city} 当前 {props.temperature}°C。"
    return content, props
```

- `content` 给模型（一句话摘要，会出现在消息文本里），`artifact` 给前端（props 模型）。
- artifact **直接返回 pydantic 模型**，不 `model_dump()`。
- 组装逻辑抽成纯函数 `build_weather_card(...)`，测试可钉死输入，不依赖外部状态。
- 工具只产出数据：不 import 事件类型、不碰流式协议。

然后在 `backend/app/ai/tools/__init__.py` 注册：

```python
from app.ai.tools.weather import get_weather
ALL_TOOLS: list[BaseTool] = [get_today_date, get_weather]
```

中间件**不用改**：`UiRenderMiddleware` 按 payload 能否通过 `UiProps` 校验决定发不发事件。

## 第 3 步：重新生成前端类型（仓库根）

```bash
bun run gen:api
```

生成物里应出现 `WeatherCardProps`，且 `UiProps` 变成可判别联合（OpenAPI 的 `discriminator.mapping` 自动维护）。**不生成就是 schema 没被 `HistoryMessage.ui` 引用链覆盖，回头查第 1 步。**

## 第 4 步：前端渲染器（`features/chat/components/`）

新建 `weather-card.tsx`（参照 `date-card.tsx`：只吃 props 渲染，不发请求、不读 store），然后在 `ui-part.tsx` 的 switch 加一个 case：

```tsx
case "weather-card":
  return <WeatherCard props={props} />
```

不改的文件（设计如此，改了反而错）：
- `stream-chat.ts` 守卫——只校验 component 是字符串，与具体组件无关
- `chat-message.ts` / `use-chat-stream.ts` / 历史回放——走通用 ui 部件，事件顺序天然保留

## 第 5 步：测试

- `backend/tests/test_tools.py` 加用例：payload 形状（钉死字段值）、`tool.invoke` 走 content/artifact 拆分（传 ToolCall dict 才拿得到 artifact，传 `{}` 只返回 content 字符串）。
- 若工具逻辑复杂，参照 `build_today_date(day)` 的模式给纯函数钉参测试。
- 前端组件渲染测试参照 `date-card` 现有用例（`bun run test`）。

## 第 6 步：验证收口

```bash
cd backend && uv run pytest -q      # 后端全绿
bun run typecheck && bun run test   # 仓库根
```

冒烟：起前后端，问一句触发工具的话（如「查一下北京天气」），确认：
1. 流式过程中卡片按事件顺序出现（文本 → 卡片 → 文本）；
2. 刷新页面后卡片仍在（历史回放路径）；
3. 卡片 key 用工具调用 id，流式重排不错位。
