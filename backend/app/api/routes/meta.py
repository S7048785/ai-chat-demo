"""基础端点：健康检查 + 回显。

这两个不是业务接口，用途是：
- /api/health 给部署探活、给前端确认后端起来了
- /api/echo 验证 POST JSON 通路（前端联调时先打这个，排除是 AI 链路的问题）
"""

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from app.api.schemas.common import HealthResponse
from app.core.config import settings

router = APIRouter(tags=["meta"])


@router.get("/health", response_model=HealthResponse, summary="健康检查")
async def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
    )


class EchoRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    message: str = Field(min_length=1)


@router.post("/echo", summary="回显请求体（联调自检）")
async def echo(payload: EchoRequest) -> dict[str, object]:
    return {"received": payload.model_dump()}
