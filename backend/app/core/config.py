"""应用配置：统一从仓库根 .env / backend/.env 读取环境变量。

命名约定：环境变量名 = 字段名大写（如 `CORS_ORIGINS`），与 .env 里现有键保持一致，
方便 Python 后端与 Next 前端共用一个 .env。
"""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/app/core/config.py → backend/
BASE_DIR = Path(__file__).resolve().parents[2]
# backend/ → 仓库根
ROOT_DIR = BASE_DIR.parent


class Settings(BaseSettings):
    """全局配置。新增配置项一律加在这里，不要在业务代码里直接读 os.environ。"""

    model_config = SettingsConfigDict(
        # 后加载的覆盖先加载的：backend/.env 优先级高于仓库根 .env
        env_file=(ROOT_DIR / ".env", BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "ai-chat-backend"
    app_version: str = "0.1.0"
    environment: str = "dev"
    api_prefix: str = "/api"

    # CORS：前端（3000）直连后端（8000），必须显式列出 origin。
    # 逗号分隔，不要用 "*"——将来会带凭证，通配符会被浏览器拒绝。
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # —— 模型（固定 deepseek + 百炼兼容端点，见 docs/ai-model-rules.md，不许擅自改）——
    dashscope_base_url: str = "https://maas.qianwenaiapi.com/compatible-mode/v1"
    chat_model: str = "deepseek-v4.1-flash-1017"

    # —— 业务预留（业务代码暂未开发，先占位，读取 .env 里的同名变量）——
    dashscope_api_key: str | None = None
    oss_access_key_id: str | None = None
    oss_access_key_secret: str | None = None
    oss_region: str | None = None
    oss_bucket: str | None = None
    oss_endpoint: str | None = None

    @property
    def cors_origin_list(self) -> list[str]:
        """把逗号分隔的 origin 拆成列表，顺带去掉空项与尾斜杠。"""
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def oss_region_id(self) -> str:
        """归一化成 OSS 真正的 region ID（V4 签名用）。

        `.env` 里常写成 `oss-cn-beijing`（阿里云控制台的 endpoint 前缀）或完整域名，
        TS 的 ali-oss 能吃，Python v2 SDK 不能——它要求签名里的 region 是 `cn-beijing`，
        否则报 `Invalid signing region in Authorization header`。
        """
        raw = (self.oss_region or "").strip()
        raw = raw.removeprefix("https://").removeprefix("http://").strip("/")
        head = raw.split(".")[0]  # oss-cn-beijing.aliyuncs.com -> oss-cn-beijing
        return head[len("oss-") :] if head.startswith("oss-") else head

    @property
    def oss_endpoint_url(self) -> str:
        """带 scheme 的 endpoint。SDK v2 按 URL 解析，裸域名会解析出错误的 region。"""
        raw = (self.oss_endpoint or f"oss-{self.oss_region_id}.aliyuncs.com").strip()
        raw = raw.removeprefix("https://").removeprefix("http://").strip("/")
        return f"https://{raw}"

    @property
    def is_dev(self) -> bool:
        return self.environment.lower() in {"dev", "development", "local"}


@lru_cache
def get_settings() -> Settings:
    """带缓存的配置读取：.env 只在进程启动时读一次。"""
    return Settings()


settings = get_settings()
