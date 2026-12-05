"""统一日志配置。

只在 create_app() 里调一次。目的是让应用日志和 uvicorn 日志用同一套格式，
避免排查时出现两种时间戳格式混在一起。
"""

import logging

from app.core.config import settings

LOG_FORMAT = "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s"
DATE_FORMAT = "%Y-%m-%d %H:%M:%S"


def setup_logging(level: str | None = None) -> None:
    log_level = (level or ("DEBUG" if settings.is_dev else "INFO")).upper()

    logging.basicConfig(
        level=log_level,
        format=LOG_FORMAT,
        datefmt=DATE_FORMAT,
        force=True,
    )

    # uvicorn 自带的 handler 会重复输出一份，清掉并让它走 root 的格式
    for name in ("uvicorn", "uvicorn.error"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True

    # access log 保留 uvicorn 的行为，只是统一级别
    logging.getLogger("uvicorn.access").setLevel(log_level)
