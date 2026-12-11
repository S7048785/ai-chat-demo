"""A2UI 工具的结构化输出测试。

不依赖真实时钟：`build_today_date` 接受显式日期，断言可以钉死到某一天。
农历侧的正确性用三个已知春节（2024/2025/2026 正月初一）作为锚点校验过。
"""

import datetime as dt

from langchain_core.messages import ToolMessage

from app.ai.tools import build_today_date, get_today_date
from app.api.schemas.ui import DateCardProps


def test_payload_matches_contract() -> None:
    """字段形状与契约一致：component 判别字段 + solar / lunar 各四字段。"""
    props = build_today_date(dt.date(2026, 12, 11))

    assert props.component == "date-card"
    assert props.solar.model_dump() == {
        "year": 2026,
        "month": 12,
        "day": 11,
        "formatted": "2026/12/11",
    }
    # 2026-12-11 是农历十一月初三（不是初二）：2026 春节为 2/17，往后推到冬月朔日 12/9
    assert props.lunar.model_dump() == {
        "year": 2026,
        "month": 11,
        "day": 3,
        "formatted": "农历丙午年十一月初三",
    }


def test_eleventh_month_is_not_named_winter() -> None:
    """十一月不能写成「冬月」，十二月同理 —— 同一字段只允许一种叫法。"""
    november = build_today_date(dt.date(2026, 12, 11)).lunar.formatted
    december = build_today_date(dt.date(2027, 1, 20)).lunar.formatted

    assert "冬月" not in november
    assert "十一月" in november
    assert "腊月" not in december
    assert "十二月" in december


def test_leap_month_keeps_number_and_marks_name() -> None:
    """闰月：数字不变（仍报 6），「闰」只出现在 formatted 里。"""
    props = build_today_date(dt.date(2025, 8, 1))

    assert props.lunar.month == 6
    assert props.lunar.formatted == "农历乙巳年闰六月初八"


def test_tool_splits_content_and_artifact() -> None:
    """模型拿到一句话，前端拿到结构化数据 —— 两者不能混在一起。

    传 ToolCall 字典（而不是空 dict）才会走 `_format_output`，
    返回带 artifact 的 ToolMessage；直接传 {} 只拿回 content 字符串。
    """
    message = get_today_date.invoke(
        {"type": "tool_call", "id": "call-1", "name": "get_today_date", "args": {}}
    )

    assert isinstance(message, ToolMessage)
    assert isinstance(message.content, str)
    assert message.content.startswith("今天公历 ")

    # 实时路径上 artifact 是 pydantic 模型（落进 checkpoint 后才变 dict，
    # 见 parse_ui_props 的说明）
    assert isinstance(message.artifact, DateCardProps)
    assert message.artifact.component == "date-card"
