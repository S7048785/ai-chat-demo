---
name: add-a2ui-component
description: 快速在本项目新增一个 A2UI 组件（后端工具 → schema → gen:api → 前端渲染器 → 测试验证全链路）。当用户要求添加组件、卡片、工具可视化（如"加个天气卡片""新增 XX 组件"）时使用。
agent_created: true
---

# 快速添加 A2UI 组件

本项目的 A2UI 链路：工具产出 artifact（pydantic props，`component` 作判别字段）→ `UiRenderMiddleware` 校验后翻译成 `UiRenderEvent` 写 custom 流 → 前端 `UiPart` 按 `props.component` switch 渲染 → `get_history` 从 checkpoint 回放卡片。**没有「工具 → 组件」注册表**：加组件只改 schema + 前端渲染器，加工具只改 `ALL_TOOLS`，两条轴互不牵连。

## 流程

1. 先向用户确认两件事，不明确不要猜：**component 值**（如 `weather-card`）与 **props 形状**（字段名、类型、单位）。
2. 读 `references/checklist.md`，按 6 步清单逐项实现，每步附 date-card 真实代码作参照。
3. 改完 schema 必须跑 `bun run gen:api`，前端类型才存在。
4. 验证收口，全绿才算完成：
   - `backend/` 下 `uv run pytest -q`
   - 仓库根 `bun run typecheck` 与 `bun run test`
5. 真机冒烟：问一句能触发新工具的话，流式与刷新后各看一次（实时流与历史回放两条路径都要出卡片）。

## 硬规则（违反必踩坑）

- `component` 判别字段**不给默认值**——给了 OpenAPI 变可选，前端可判别联合失效。
- 工具 artifact 直接返回 **pydantic 模型**，不要 `model_dump()`。
- **不要写 `isinstance(artifact, dict)`**：实时流里是模型实例、checkpoint 回读是 dict，`parse_ui_props` 的 `TypeAdapter.validate_python` 两种都吃。
- 前端守卫只校验「component 是字符串」，不判断认识与否；不认识的组件渲染 `null`（工具的文本摘要 content 本来就在消息里，信息不丢）。
- React key 用事件 id（= 工具调用 id），不用数组下标。

完整原理与坑清单见 `references/checklist.md` 与 `docs/如何实现简单自定义a2ui.md`。
