"""OSS 上传路由（multipart/form-data）。

契约沿用旧实现：POST /api/oss/upload，字段名 `file`，成功返回 `{url, key}`，
失败返回统一错误形状（`detail` + `code`，由全局异常处理产出）。
"""

import logging
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, File, UploadFile

from app.api.schemas.chat import OssUploadResponse
from app.exceptions import AppError
from app.services.oss import CONTENT_TYPES, OssService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/oss", tags=["oss"])

# 单文件大小上限：2MB。与前端 chat-input.tsx 的 MAX_SIZE 保持一致，
# 前端先拦一道，这里再兜一道（防止绕过前端直接打接口）。
MAX_SIZE = 2 * 1024 * 1024


@router.post("/upload", response_model=OssUploadResponse, summary="上传一张图片，返回公网 url")
async def upload_image(file: UploadFile = File(...)) -> OssUploadResponse:
    filename = file.filename or ""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in CONTENT_TYPES:
        raise AppError(f"不支持的图片格式：.{ext}", status_code=400, code="unsupported_type")

    data = await file.read()
    if len(data) > MAX_SIZE:
        raise AppError("文件大小不能超过 2MB", status_code=400, code="file_too_large")
    if not data:
        raise AppError("文件内容为空", status_code=400, code="empty_file")

    # 对象名：年/月/日/随机串.ext（与旧实现一致），便于按天归档与清理
    now = datetime.now(UTC)
    key = f"{now:%Y/%m/%d}/{uuid.uuid4().hex[:8]}.{ext}"

    url = await OssService.upload_image(key, data)
    return OssUploadResponse(url=url, key=key)
