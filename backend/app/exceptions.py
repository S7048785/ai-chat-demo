"""统一异常与错误响应。

前端 lib/api-client.ts 读的是 FastAPI 默认的 `{"detail": ...}`，所以这里保留 detail 字段；
额外附带的 `code` 只用于日志与前端区分错误类型，不影响已有调用方。
"""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

logger = logging.getLogger(__name__)


class AppError(Exception):
    """业务异常：抛出后由 handler 转成标准错误响应，不要在路由里手写 JSONResponse。"""

    def __init__(self, message: str, *, status_code: int = 400, code: str = "bad_request") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def _error_response(status_code: int, message: str, code: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"detail": message, "code": code})


async def _app_error_handler(_: Request, exc: AppError) -> JSONResponse:
    return _error_response(exc.status_code, exc.message, exc.code)


async def _validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    """把 422 的 loc / msg 列表压成一句可直接展示的话。"""
    parts: list[str] = []
    for err in exc.errors():
        # loc 形如 ("body", "threadIds", 0)，去掉 body 前缀后拼成 threadIds.0
        loc = ".".join(str(item) for item in err.get("loc", ()) if item != "body")
        msg = str(err.get("msg", "参数不合法"))
        parts.append(f"{loc}: {msg}" if loc else msg)
    return _error_response(422, "; ".join(parts) or "参数校验失败", "validation_error")


async def _unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    # 未捕获异常统一在这打 traceback，避免只回 500 却查不到原因
    logger.exception("未处理异常 %s %s", request.method, request.url.path)
    return _error_response(500, "服务器内部错误", "internal_error")


def register_exception_handlers(app: FastAPI) -> None:
    """在 create_app() 里调一次，保证所有错误响应形状一致。"""
    app.add_exception_handler(AppError, _app_error_handler)  # type: ignore[arg-type]
    app.add_exception_handler(RequestValidationError, _validation_error_handler)  # type: ignore[arg-type]
    app.add_exception_handler(Exception, _unhandled_error_handler)
