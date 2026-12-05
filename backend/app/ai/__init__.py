"""AI 域：模型接入、agent 组装、会话记忆。

业务代码暂未开发，预留以下文件（与旧 TS 实现的分工一一对应）：
- agent.py        agent 组装（模型 + 工具 + 系统提示词）
- checkpointer.py 会话记忆（LangGraph SqliteSaver，按 thread_id 隔离）
- middleware/     按请求上下文切换 思考 / 联网、调用次数上限
- prompts/        system prompt

依赖（langchain / langgraph / dashscope）等真正开发对话接口时再加进 pyproject。
"""
