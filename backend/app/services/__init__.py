"""业务层。

规矩（见 docs/agents/hard-rules.md）：
- 只写业务，不 import FastAPI 的 Request / Response
- 不在这里拼 SQL 之外的 HTTP 细节（状态码、header 属于路由层）
- 实例状态用依赖注入传进来，别用模块级全局变量

业务代码暂未开发。
"""
