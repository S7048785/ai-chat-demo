"""FastAPI 应用入口。

启动（都在 backend/ 目录下执行）：

    uv run uvicorn app.main:app --reload --port 8000

前端（3000）直连这里，CORS 在 config.py 的 cors_origins 里放行。

生命周期：启动时建 sessions 表、连 checkpoints 库（建 LangGraph 的表），
关闭时释放 aiosqlite 连接。agent 依赖 checkpointer，所以是懒加载（首个请求时建）。
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRoute

from app.ai.checkpointer import CheckpointerService
from app.api.router import api_router
from app.core.config import settings
from app.core.db import init_db
from app.core.logging import setup_logging
from app.exceptions import register_exception_handlers

logger = logging.getLogger(__name__)


def operation_id(route: APIRoute) -> str:
    """operationId 直接用路由函数名（`list_sessions` / `upload_image` …）。

    FastAPI 默认是 `{函数名}_{路径}_{方法}`（`list_sessions_api_ai_sessions_get`），
    前端用它生成 SDK 函数名会变成一长串。前端用 Hey API 直接从这份 OpenAPI 生成
    客户端，所以这里把 id 钉成稳定的短名 —— **它属于前端契约，改名等于改 API**。
    """
    return route.name


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    init_db()
    await CheckpointerService.startup()
    logger.info("SQLite 就绪：data/sessions.sqlite、data/checkpoints.sqlite")
    try:
        yield
    finally:
        await CheckpointerService.shutdown()
        logger.info("SQLite 连接已关闭")


def create_app() -> FastAPI:
    """应用工厂：日志 → 中间件 → 异常处理 → 路由，顺序别乱。"""
    setup_logging()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
        # operationId 要稳定且简短：前端 Hey API 用它生成 SDK 函数名
        generate_unique_id_function=operation_id,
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
