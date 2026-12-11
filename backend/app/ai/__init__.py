"""AI 域：模型接入、agent 组装、会话记忆、工具、流式协议。

- `agent.py`        agent 组装（模型 + 工具 + middleware + 记忆）
- `model.py`        模型实例工厂（端点、key、extra_body 基线）
- `checkpointer.py` 会话记忆（LangGraph SqliteSaver，按 thread_id 隔离）
- `prompts.py`      system prompt 常量
- `events/`         流式事件契约（base / chat / ui），前端 SSE 帧的唯一事实来源
- `stream.py`       SSE 编码（事件 → `data: {json}`，异常兜底）
- `tools/`          agent 工具 + 「工具 → 前端组件」注册表
- `middleware/`     思考/联网开关（model_options）、工具产物转 UI 事件（ui_render）、
                    共享 context 契约（context）
"""
