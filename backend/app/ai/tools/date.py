"""日期工具：返回公历 + 农历的结构化数据。

工具的职责边界：
- 只产出**数据**（`DateCardProps`，契约在 `app/api/schemas/ui.py`），不 import 事件类型、
  不碰流式协议。产物能不能渲染、由谁渲染，由 `UiRenderMiddleware` 按 payload 的
  `component` 判别字段决定。
- 直接返回 **pydantic 模型**，不手动 dump。注意它在两条路径上的形态不同：
  实时流里中间件拿到的是模型实例，落进 checkpoint 后读回的是 dict ——
  这是 langgraph 的序列化行为，`parse_ui_props` 两种都收。

日期计算抽成纯函数 `build_today_date(day)`，测试可以钉死某一天，不用冻结系统时钟。
"""

import datetime as dt

from langchain_core.tools import tool
from lunar_python import Solar

from app.api.schemas.ui import DateCardProps, LunarDate, SolarDate

# 农历月序：lunar_python 对 11/12 月返回「冬/腊」，这里统一成「十一月/十二月」，
# 避免同一个字段在不同月份出现两套叫法。表里只存「几」，末尾再拼「月」。
_MONTH_NUMERALS = ("正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")


def _lunar_month_name(month: int) -> str:
    """农历月名。lunar_python 的约定：负数 = 闰月（-6 表示闰六月）。"""
    index = abs(month) - 1
    if not 0 <= index < len(_MONTH_NUMERALS):
        raise ValueError(f"农历月份超出范围：{month}")
    return f"{'闰' if month < 0 else ''}{_MONTH_NUMERALS[index]}月"


def build_today_date(day: dt.date | None = None) -> DateCardProps:
    """组装日期卡片的 props。`day` 为空时取今天（抽成参数只为可测试）。"""
    solar_date = day or dt.date.today()
    lunar = Solar.fromYmd(solar_date.year, solar_date.month, solar_date.day).getLunar()

    return DateCardProps(
        component="date-card",
        solar=SolarDate(
            year=solar_date.year,
            month=solar_date.month,
            day=solar_date.day,
            formatted=f"{solar_date.year}/{solar_date.month:02d}/{solar_date.day:02d}",
        ),
        lunar=LunarDate(
            year=lunar.getYear(),
            month=abs(lunar.getMonth()),
            day=lunar.getDay(),
            formatted=(
                f"农历{lunar.getYearInGanZhi()}年"
                f"{_lunar_month_name(lunar.getMonth())}"
                f"{lunar.getDayInChinese()}"
            ),
        ),
    )


@tool(response_format="content_and_artifact")
def get_today_date() -> tuple[str, DateCardProps]:
    """获取今天的日期，同时给出公历和农历。

    当用户问「今天几号」「今天星期几」「今天农历是什么日子」这类
    与当前日期有关的问题时调用。不要凭记忆猜日期，一律调用本工具。
    """
    props = build_today_date()
    content = f"今天公历 {props.solar.formatted}，{props.lunar.formatted}。"
    return content, props
