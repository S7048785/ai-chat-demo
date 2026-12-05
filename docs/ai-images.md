> ⚠️ 历史文档（Hono/TS 时期）：文中 `server/api/...` 代码已在本分支删除，文件路径与 Hono 用法请忽略。

> 仍然有效的部分：会话契约、模型/联网规则、踩坑结论。新栈结构与迁移进度见 `docs/fastapi-backend.md`。

# 图片上传（多模态）

> 改输入框选图、`/api/oss/upload`、或历史回显时读。核心约束是**只传 OSS url，不传 File / base64**。

## 一、链路

```
输入框选图
  → 本地 object URL 立即回显
  → 同时 POST /api/oss/upload（multipart，2MB 上限、扩展名白名单）
  → 拿到公网 url
  → 发送时以 FileUIPart { type: "file", mediaType, url } 交给 sendMessage
```

## 二、四个坑

1. **不要传 `FileList` / base64。** AI SDK 会把 `File` 转成 data URL 塞进 parts，请求体直接膨胀到 MB 级。必须传已上传的 OSS url。
2. **后端不用为图片加逻辑。** `toBaseMessages` 对 `mediaType` 以 `image/` 开头的 file part 会转成 `{ type: "image", url }`，`@langchain/openai` 再转成 `image_url`（模型原生多模态，实测表见 `docs/langchain-initChatModel.md`）。
3. **历史回显靠 `getHistory` 的 `images: string[]`**（从 checkpoint 的 image block 取 url）。纯图片消息没有文本，会话标题兜底成 `[图片]`。
4. **上传未完成时禁止发送。** `canSend` 里有 `!uploading`，否则会丢掉还没拿到 url 的图。
