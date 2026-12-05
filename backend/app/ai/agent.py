"""agent 组装层：模型 + middleware 链 + checkpointer。

分工（与 services/chat.py）：
- 本文件只管「agent 怎么搭出来」——模型端点、middleware 顺序、记忆挂载。
  改这里等于改所有对话的行为，动手前先读 ROLE.md 第三节。
- services/chat.py 只管「agent 怎么被调用」，不碰模型配置。

惰性单例：首次请求时才建 agent。必须在 checkpointer.startup() 之后调用，
所以不放在 import 期创建。
"""

from typing import Any

from langchain.agents import create_agent

from app.ai.checkpointer import CheckpointerService
from app.ai.middleware.model_options import ModelOptions, ModelOptionsMiddleware
from app.ai.model import build_chat_model


class AgentFactory:
    _agent: Any = None

    @classmethod
    def get(cls) -> Any:
        if cls._agent is None:
            cls._agent = create_agent(
                model=build_chat_model(),
                # 思考/联网开关：按每轮 context 覆盖 extra_body
                middleware=[ModelOptionsMiddleware()],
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
