"""流式事件基类。

所有事件都是**不可变快照**：建好即发出，中途谁都不该改它。
`type` 由子类用 `Literal` 钉死，所以这里只留一个抽象的 `str` 占位。
"""

from pydantic import BaseModel, ConfigDict


class BaseStreamEvent(BaseModel):
    """所有流式事件的公共基类。"""

    model_config = ConfigDict(frozen=True)

    type: str
