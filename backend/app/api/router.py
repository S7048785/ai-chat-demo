"""路由汇总层：只做 include_router，不写任何端点逻辑。

分层硬规则见仓库根 ROLE.md：
- 端点实现放 app/api/routes/ 下的模块，每个模块一个 APIRouter
- 前缀统一在 main.py 用 settings.api_prefix 挂载，路由模块内部不要再写 /api
"""

from fastapi import APIRouter

from app.api.routes import meta

api_router = APIRouter()
api_router.include_router(meta.router)
