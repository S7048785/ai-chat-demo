"""把 FastAPI 的 OpenAPI 文档导出成文件，供前端 Hey API 生成 SDK。

为什么导出成文件而不是让前端去拉 `http://127.0.0.1:8000/openapi.json`：
- 生成 SDK 不该依赖后端进程在跑（CI、新克隆的仓库都要能跑）；
- 后端没启动时 `openapi_url` 是 None（生产环境关掉了），前端根本拉不到；
- 导出的 json 进版本库，改接口就是改一个可 diff 的产物 —— 前后端契约能 review。

不启动 uvicorn、不连数据库：只 import app 拿 schema。

用法（仓库根执行）：pnpm api:spec
"""

import json
import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_ROOT))

from app.main import app  # noqa: E402 —— 必须先插 sys.path 再 import

OUTPUT = BACKEND_ROOT / "openapi.json"


def main() -> None:
    spec = app.openapi()
    OUTPUT.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    paths = spec.get("paths", {})
    operations = sum(len(methods) for methods in paths.values())
    target = OUTPUT.relative_to(BACKEND_ROOT.parent)
    print(f"wrote {target}：{len(paths)} paths / {operations} operations")


if __name__ == "__main__":
    main()
