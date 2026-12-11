"""路由汇总层：只做 include_router，不写任何端点逻辑。

分层硬规则见 docs/agents/hard-rules.md：
- 端点实现放 app/api/routes/ 下的模块，每个模块一个 APIRouter
- `/api` 前缀统一在 main.py 挂载；业务模块内部只写自己的分组前缀（/ai、/oss）
"""

from fastapi import APIRouter

from app.api.routes import chat, meta, oss

api_router = APIRouter()
api_router.include_router(meta.router)
api_router.include_router(chat.router)
api_router.include_router(oss.router)
