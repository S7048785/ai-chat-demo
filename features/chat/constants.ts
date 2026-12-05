/**
 * 聊天输入区的共享常量。
 *
 * 放在独立文件而不是 hook 或组件里：输入框（壳）和上传 hook（逻辑）都要用，
 * 避免壳反过来 import hook（那会让展示层依赖逻辑层）。
 */

/** 与后端白名单保持一致（backend/app/api/routes/oss.py） */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp"

/** 与后端 MAX_SIZE 保持一致：2MB。前端提前拦，避免白传一遍再被 400 */
export const MAX_IMAGE_SIZE = 2 * 1024 * 1024

/** 单条消息最多带几张图：太多会拖慢上传与模型请求，也超出界面一屏能看清的量 */
export const DEFAULT_MAX_IMAGES = 3
