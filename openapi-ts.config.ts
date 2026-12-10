import { defineConfig } from "@hey-api/openapi-ts"

/**
 * 从后端导出的 OpenAPI 文档生成类型安全的 SDK（`lib/api/generated/`）。
 *
 * 流程（**仓库根**执行 `bun run gen:api`）：
 * 1. `backend/scripts/export_openapi.py` 把 FastAPI 的 schema 写成 `backend/openapi.json`
 * 2. 本配置把它生成成 TS 客户端
 *
 * 生成目录**只读**：不要手改，下次生成就覆盖了。要改接口行为改后端，
 * 要改生成风格改这里。
 *
 * 注意：生成器内部用 TypeScript 编译器 API（AST 生成），所以项目 TS 必须是 6.x；
 * TS 7 是原生编译器，只导出版本号，没有那套 API。
 */
export default defineConfig({
  input: "./backend/openapi.json",
  output: "lib/api/generated",
})
