"""agent 组装层：模型 + middleware 链 + checkpointer。

分工（与 services/chat.py）：
- 本文件只管「agent 怎么搭出来」——模型端点、middleware 顺序、记忆挂载。
  改这里等于改所有对话的行为，动手前先读 docs/agents/hard-rules.md 第三节。
- services/chat.py 只管「agent 怎么被调用」，不碰模型配置。

惰性单例：首次请求时才建 agent。必须在 checkpointer.startup() 之后调用，
所以不放在 import 期创建。
"""

from langchain.agents import create_agent
from langchain.agents.middleware.types import AgentState, InputAgentState, OutputAgentState
from langgraph.graph.state import CompiledStateGraph

from app.ai.checkpointer import CheckpointerService
from app.ai.middleware.context import ModelOptions
from app.ai.middleware.model_options import ModelOptionsMiddleware
from app.ai.middleware.ui_render import UiRenderMiddleware
from app.ai.model import build_chat_model
from app.ai.tools import ALL_TOOLS

# agent 图的精确类型。
# `create_agent` 自己的返回注解里带 Any（response_format=None 时 ResponseT 退化成 Any），
# 这里在边界上把它固定成具体参数：状态用 object（我们从不读 response_format），
# context 用 ModelOptions。这样 Any 不会扩散到 services/chat.py 的调用处。
type AgentGraph = CompiledStateGraph[
    AgentState[object], ModelOptions, InputAgentState, OutputAgentState[object]
]


class AgentFactory:
    _agent: AgentGraph | None = None

    @classmethod
    def get(cls) -> AgentGraph:
        if cls._agent is None:
            cls._agent = create_agent(
                model=build_chat_model(),
                # 工具清单在 app/ai/tools/__init__.py 汇总，这里只消费
                tools=ALL_TOOLS,
                middleware=[
                    # 顺序有讲究：ModelOptions 在最外层，保证 extra_body 覆盖对所有节点生效
                    ModelOptionsMiddleware(),
                    # 工具执行完把结构化产物翻成 UI 事件（按 payload 的 component 判别，不认识具体工具）
                    UiRenderMiddleware(),
                ],
                # 与 middleware 共用同一份 context 契约，保证 astream(context=...) 类型对得上
                context_schema=ModelOptions,
                # 会话记忆：同一 thread_id 自动续上历史
                checkpointer=CheckpointerService.get(),
                # system_prompt 暂不启用：TS 版写了私人厨师 prompt 但没传进来，
                # 这里保持一致，等确定要做「食谱助手」时再打开 app/ai/prompts.py 的常量
            )
        return cls._agent

    @classmethod
    def reset(cls) -> None:
        """测试用：丢掉单例，让下次 get() 重建（换 checkpointer 时也需要）。"""
        cls._agent = None
