import OSS from "ali-oss"

/**
 * OSS 业务层：封装阿里云 OSS 的上传逻辑。
 *
 * 设计约定（与 server/api/ai/ai-service.ts 一致）：
 * - 纯业务，不 import Hono 的 Context。
 * - 用 abstract class 作「静态方法容器」：abstract 表示禁止实例化，
 *   所有方法都是 static，单例用 static 私有字段承载。
 */
export abstract class OssService {
  // 惰性单例：首次调用时才真正创建 OSS client，之后复用。
  private static client: OSS | null = null

  private static getClient(): OSS {
    if (!OssService.client) {
      const { OSS_REGION, OSS_ACCESS_KEY_ID, OSS_ACCESS_KEY_SECRET, OSS_BUCKET } =
        process.env

      if (!OSS_REGION || !OSS_ACCESS_KEY_ID || !OSS_ACCESS_KEY_SECRET || !OSS_BUCKET) {
        throw new Error(
          "OSS 配置缺失：请确认 .env 中已设置 OSS_REGION / OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET / OSS_BUCKET"
        )
      }

      OssService.client = new OSS({
        region: OSS_REGION,
        accessKeyId: OSS_ACCESS_KEY_ID,
        accessKeySecret: OSS_ACCESS_KEY_SECRET,
        bucket: OSS_BUCKET,
      })
    }
    return OssService.client
  }

  /**
   * 上传一张图片到 OSS，返回可公开访问的 URL。
   *
   * @param key OSS 对象名（含目录前缀，如 images/xxx.png）。同一 key 会覆盖旧文件。
   * @param buffer 图片二进制内容
   */
  static async uploadImage(key: string, buffer: Buffer): Promise<string> {
    const oss = OssService.getClient()

    const result = await oss.put(key, buffer, {
      // 覆盖写时给新文件正确的 Content-Type，保证浏览器能直接渲染
      headers: { "Content-Type": OssService.contentTypeFromKey(key) },
    })

    // result.url 是 SDK 拼好的完整访问地址（默认 http，替换为 https）
    return result.url.replace(/^http:\/\//, "https://")
  }

  /** 根据文件扩展名推断 Content-Type，未知时回退到通用的二进制类型 */
  private static contentTypeFromKey(key: string): string {
    const ext = key.split(".").pop()?.toLowerCase() ?? ""
    const map: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      bmp: "image/bmp",
    }
    return map[ext] ?? "application/octet-stream"
  }
}
