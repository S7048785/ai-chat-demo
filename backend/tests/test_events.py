"""流式事件模型的测试：线上 JSON 形状 + 类型约束。

协议是前后端契约，所以这里断言的是**字节级**的样子（`encode_frame` 的返回值），
而不是"模型能构造出来"——前端按这些字段名解析，改一个字母就是 breaking。
"""

import pytest
from pydantic import ValidationError

from app.ai.events import DoneEvent, ErrorEvent, ReasoningDeltaEvent, TextDeltaEvent
from app.ai.stream import encode_frame
from app.api.schemas.chat import TokenUsage


def test_reasoning_delta_frame() -> None:
    assert encode_frame(ReasoningDeltaEvent(delta="先想")) == (
        'data: {"type":"reasoning-delta","delta":"先想"}\n\n'
    )


def test_text_delta_frame() -> None:
    assert encode_frame(TextDeltaEvent(delta="你好")) == (
        'data: {"type":"text-delta","delta":"你好"}\n\n'
    )


def test_done_frame_keeps_usage() -> None:
    usage = TokenUsage(input_tokens=3, output_tokens=2, total_tokens=5)
    assert encode_frame(DoneEvent(usage=usage)) == (
        'data: {"type":"done","usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}\n\n'
    )


def test_done_frame_omits_empty_usage() -> None:
    """没有用量时不发 `usage: null`：前端少判一种情况。"""
    assert encode_frame(DoneEvent()) == 'data: {"type":"done"}\n\n'


def test_error_frame() -> None:
    assert encode_frame(ErrorEvent(detail="对话失败")) == (
        'data: {"type":"error","detail":"对话失败"}\n\n'
    )


def test_type_is_pinned_by_class() -> None:
    """类型写错当场报错，不用等前端解析失败才被发现。"""
    with pytest.raises(ValidationError):
        ReasoningDeltaEvent(type="text-delta", delta="x")  # type: ignore[call-arg]


def test_delta_is_required() -> None:
    with pytest.raises(ValidationError):
        TextDeltaEvent()  # type: ignore[call-arg]
