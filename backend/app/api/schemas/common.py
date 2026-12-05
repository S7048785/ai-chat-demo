"""通用响应模型。"""

from typing import Literal

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str


class ErrorResponse(BaseModel):
    """统一错误响应形状，与 app/exceptions.py 保持一致。"""

    detail: str
    code: str | None = None
