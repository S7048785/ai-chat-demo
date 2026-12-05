"""骨架自检：健康检查、POST 通路、CORS 预检。

跑法（backend/ 下）：uv run pytest -q
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_ok() -> None:
    res = client.get("/api/health")
    assert res.status_code == 200

    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "ai-chat-backend"


def test_echo_roundtrip() -> None:
    res = client.post("/api/echo", json={"message": "hi"})
    assert res.status_code == 200
    assert res.json() == {"received": {"message": "hi"}}


def test_validation_error_is_flattened() -> None:
    """空 message 触发 422，detail 应是一句可展示的字符串而不是对象数组。"""
    res = client.post("/api/echo", json={"message": ""})
    assert res.status_code == 422

    detail = res.json()["detail"]
    assert isinstance(detail, str)
    assert "message" in detail


def test_cors_preflight_allows_frontend_origin() -> None:
    res = client.options(
        "/api/health",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert res.status_code == 200
    assert res.headers["access-control-allow-origin"] == "http://localhost:3000"
