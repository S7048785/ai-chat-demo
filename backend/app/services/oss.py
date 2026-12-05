"""OSS 业务层：上传图片并返回公网 url。

用阿里云 OSS Python SDK v2（`alibabacloud-oss-v2`），不是老的 oss2。
- 装：`uv add alibabacloud-oss-v2`
- import：`alibabacloud_oss_v2 as oss`
- 上传：`client.put_object(oss.PutObjectRequest(bucket, key, body, content_type))`

v2 SDK 的返回值里没有拼好的 url（只有 status/etag/request_id），
所以公网地址由我们自己按 `https://{bucket}.{endpoint}/{key}` 拼——
前提是 bucket 公共读，或该 key 已设为公共读。
"""

import logging

import alibabacloud_oss_v2 as oss
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.exceptions import AppError

logger = logging.getLogger(__name__)

CONTENT_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg": "image/svg+xml",
    "bmp": "image/bmp",
}


def content_type_of(ext: str) -> str:
    return CONTENT_TYPES.get(ext.lower(), "application/octet-stream")


class OssService:
    _client: oss.Client | None = None

    @classmethod
    def _get_client(cls) -> oss.Client:
        if cls._client is not None:
            return cls._client

        missing = [
            name
            for name, value in (
                ("OSS_ACCESS_KEY_ID", settings.oss_access_key_id),
                ("OSS_ACCESS_KEY_SECRET", settings.oss_access_key_secret),
                ("OSS_REGION", settings.oss_region),
                ("OSS_BUCKET", settings.oss_bucket),
            )
            if not value
        ]
        if missing:
            raise AppError(
                f"OSS 配置缺失：{', '.join(missing)}",
                status_code=500,
                code="missing_config",
            )

        cfg = oss.config.load_default()
        cfg.credentials_provider = oss.credentials.StaticCredentialsProvider(
            access_key_id=settings.oss_access_key_id,
            access_key_secret=settings.oss_access_key_secret,
        )
        cfg.region = settings.oss_region_id
        if settings.oss_endpoint:
            # endpoint 要带 https://，SDK v2 会按 URL 解析；裸域名会推出错误的 signing region
            cfg.endpoint = settings.oss_endpoint_url

        cls._client = oss.Client(cfg)
        return cls._client

    @classmethod
    async def upload_image(cls, key: str, data: bytes) -> str:
        """上传一张图片，返回公网 url。同 key 会覆盖。"""
        client = cls._get_client()
        bucket = settings.oss_bucket

        def _put() -> None:
            # SDK 是同步阻塞的，丢到线程池，别卡事件循环
            client.put_object(
                oss.PutObjectRequest(
                    bucket=bucket,
                    key=key,
                    body=data,
                    content_type=content_type_of(key.rsplit(".", 1)[-1]),
                )
            )

        await run_in_threadpool(_put)
        return cls.public_url(key)

    @classmethod
    def public_url(cls, key: str) -> str:
        endpoint = (settings.oss_endpoint or f"oss-{settings.oss_region_id}.aliyuncs.com").strip()
        endpoint = endpoint.removeprefix("https://").removeprefix("http://").rstrip("/")
        return f"https://{settings.oss_bucket}.{endpoint}/{key}"
