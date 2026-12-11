# 如何实现简单自定义 A2UI

> 思路一句话：工具产出「给模型的一句话 + 给前端的卡片」，中间件把它翻译成流式事件，前端按事件渲染。加一张新卡片只改 schema + 渲染器，加一个新工具只改工具本身。

## 1. 工具：content 与 artifact 分离

```python
@tool(response_format="content_and_artifact")
def get_today_date(...) -> tuple[str, DateCardProps]:
    return "今天公历 2026/12/11", DateCardProps(component="date-card", ...)
```

- `content` 给模型（一句话摘要），`artifact` 给前端（结构化 payload）。
- artifact 直接返回 **pydantic 模型**：langgraph 序列化会自动转 dict 落 checkpoint，读回来也是 dict。

## 2. payload schema：component 当判别字段

```python
class DateCardProps(BaseModel):
    component: Literal["date-card"]   # 判别字段，不给默认值
    solar: SolarDate
    lunar: LunarDate

UiProps = Annotated[DateCardProps, Field(discriminator="component")]
```

- 放 `api/schemas/ui.py`，让 `HistoryMessage.ui` 引用它 → 自动进 OpenAPI → 前端 `bun run gen:api` 拿类型，**不另建同步机制**。
- `component` 给默认值会在 OpenAPI 里变可选，前端没法做可判别联合。

## 3. 中间件：把 artifact 翻译成 UI 事件

```python
class UiRenderMiddleware(AgentMiddleware):
    def __init__(self, adapter): ...          # 校验器（UiProps 判别联合）

    async def awrap_tool_call(self, request, handler):
        result = await handler(request)
        msg = result[-1]                       # ToolMessage
        props = parse_ui_props(msg.artifact)   # 合法才发事件
        if props is not None:
            get_stream_writer()(UiRenderEvent(id=msg.tool_call_id, props=props))
        return result
```

- 写进 LangGraph 的 **custom 流**（`get_stream_writer()`），工具本身不依赖事件类型。
- `parse_ui_props` 用 `TypeAdapter.validate_python`，**同时吃模型实例和 dict 两种形态**（实时流是实例、checkpoint 回读是 dict）——写 `isinstance(artifact, dict)` 会导致卡片「发消息看不到、刷新才出现」。
- 没有「工具 → 组件」注册表：校验通过就渲染，加组件不碰中间件。

## 4. 流式：多路分流

```python
agent.astream(inputs, config, stream_mode=["messages", "custom"])
```

- messages 流：文本 / 思考增量；custom 流：`UiRenderEvent`。
- 按 `isinstance(payload, UiRenderEvent)` 分流，不按 mode 字符串。
- 事件 id 用**工具调用 id**，前端当 React key（实时流与历史回放同源）。

## 5. 前端：按事件追加 parts，按序渲染

- `stream-chat.ts` 加 `ui-render` 分支：守卫只查「是对象且 component 是字符串」，不判断认不认识（那是渲染层的事）。
- `ChatPart` 加 ui 变体；`appendUiPart` 先收尾当前 part 再 push 卡片，**保持事件到达顺序**。
- 渲染按 `parts.map()` 逐段来，不要把 text 拼成一整段（会丢顺序）；不认识的组件渲染 null。
- key 用事件 id，不用数组下标（流式重排会错位）。

## 6. 历史回放

`get_history` 遍历 checkpoint 消息：`ToolMessage.artifact` → `parse_ui_props` → 暂存 `pending_ui`，归属**紧随其后的 assistant 消息**（时序：`AIMessage(tool_calls)` → `ToolMessage` → `AIMessage(回答)`）。

## 坑清单

| 坑 | 结论 |
| --- | --- |
| artifact 两种形态 | 用 `TypeAdapter.validate_python` 统一吃，别 isinstance(dict) |
| 列表 key | 用工具调用 id，不用下标 |
| component 默认值 | 不给，否则联合类型失效 |
| 事件顺序 | 按 parts 到达顺序渲染，别拼 text |
