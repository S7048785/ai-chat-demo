# 代码规范（靠自觉，不挂工具链）

> 由 `AGENTS.md` 第八节索引。写后端代码前读一遍；review 时按这里逐条对。
> 后端**不装** ruff / mypy（2026-12-11 决定）。需要临时检查又不污染项目依赖时：
> `uvx ruff check backend/`、`uvx mypy backend/app`。

## 硬规则：禁止 `Any`

`backend/` 的业务代码（`app/`、`scripts/`）不允许出现 `Any`。`tests/` 例外 ——
断言里要索引松散的 dict、伪造第三方对象，硬套精确类型只会把噪音堆进测试。

| 场景 | 用什么 |
| --- | --- |
| 窄化边界（第三方返回的未知形状，函数体内 isinstance 判断） | `object` —— 强制先窄化才能用 |
| 结构化数据 / JSON payload | `TypedDict` 或 pydantic 模型 |
| 第三方泛型 | 写出具体类型参数（如 `CompiledStateGraph[AgentState[object], ...]`） |
| 实在拿不到类型 | `cast(...)` 显式声明，**并在旁边写明理由** |

库自身带 `Any` 的地方（如 `BaseMessage.content: str | list[str | dict[Any, Any]]`）
不算违规，但不许抄进我们自己的注解。

## 风格

- 行宽 100，双引号，空格缩进，LF 换行
- import 顺序：标准库 → 第三方 → first-party（`app`），组内按字母序
- 类型用 `X | None` 而不是 `Optional[X]`（Python 3.13）
- 每轮模型参数走 `request.override(model_settings=...)`，不要用 `model_copy` 造新模型实例

## 注释

- 写"为什么"，不写"是什么"。凡是绕过框架默认行为、用了 `cast` / `type: ignore`、
  或某个数字/字符串有讲究的地方，必须写清原因
- 引用历史实现（langchain.js 时期）的论证要标注清楚；换成 Python 后不成立的论证必须删掉，
  别让后人照着错的理由改代码

## 目录归属

新增文件先想清楚它属于哪一层，别把东西堆进现有文件：

| 内容 | 放哪 |
| --- | --- |
| 流式事件（前后端契约） | `app/ai/events/`，按 base / chat / ui 拆，`__init__.py` 只做汇总导出 |
| A2UI 组件的 props 契约 | `app/api/schemas/ui.py` —— 必须放这儿才能进 OpenAPI 给前端生成类型 |
| agent 工具 | `app/ai/tools/`，一个工具一个模块；**不需要**声明「对应哪个组件」，产物本身就是 props |
| middleware | `app/ai/middleware/`，一个关注点一个文件；共享的 context 契约放 `context.py` |
| 业务逻辑 | `app/services/`，不碰 Request/Response |
