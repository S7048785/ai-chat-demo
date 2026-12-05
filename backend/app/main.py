"""FastAPI 应用入口。

启动（都在 backend/ 目录下执行）：

    uv run uvicorn app.main:app --reload --port 8000

前端（3000）直连这里，CORS 在 config.py 的 cors_origins 里放行。
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.core.logging import setup_logging
from app.exceptions import register_exception_handlers


def create_app() -> FastAPI:
    """应用工厂：日志 → 中间件 → 异常处理 → 路由，顺序别乱。"""
    setup_logging()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        # 生产环境关掉交互文档，避免把内部接口结构暴露出去
        docs_url="/docs" if settings.is_dev else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.is_dev else None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    register_exception_handlers(app)
    app.include_router(api_router, prefix=settings.api_prefix)
    return app


app = create_app()
