"use client"

import { useCallback, useLayoutEffect, useRef } from "react"

/** 距底部小于该值时视为「在底部」，流式内容增长时自动跟随 */
const STICKY_THRESHOLD = 40

/**
 * 聊天「自动滚底 + 翻历史不打扰」滚动逻辑（DeepSeek chat-demo 方案）。
 *
 * 返回两个 ref，调用方分别挂到滚动容器和内容层上：
 * - scrollRef  → 滚动容器（overflow-y: auto 的那个元素）
 * - contentRef → 内容层（滚动容器内部的第一个子元素，包裹所有消息）
 *
 * 行为：
 * - 在底部时，新消息插入 / 流式增长会自动滚到底部；
 * - 用户上滑翻历史时停止跟随，滑回底部后恢复跟随。
 *
 * 实现要点（详见 docs/deepseek-scroll.md）：
 * - 用 stickyRef 记录「是否跟随底部」；
 * - ResizeObserver 监听内容/容器尺寸变化触发滚底（受 stickyRef 控制）；
 * - scroll 事件判断方向更新 stickyRef（上滑 = 停止，滑回底部 = 恢复）；
 * - 全部用 useLayoutEffect，抢在浏览器绘制前调 scrollTop，避免闪烁。
 */
export function useStickyScroll() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const stickyRef = useRef(true) // 是否跟随底部
  const scrollTopRef = useRef(0) // 上一次 scrollTop，用于判断滚动方向

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el && stickyRef.current) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
    }
  }, [])

  // 内容（消息/流式增长）或容器尺寸变化时，按当前 sticky 状态决定是否跟底
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) return
    const observer = new ResizeObserver(scrollToBottom)
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [scrollToBottom])

  // 监听用户滚动：上滑离开底部则停止跟随，滑回底部则恢复
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      const nearBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD
      // 仅在用户向上滚动时停止跟随；布局或内容增高导致的 scrollTop 变化不算
      if (nearBottom) {
        stickyRef.current = true
      } else if (el.scrollTop < scrollTopRef.current) {
        stickyRef.current = false
      }
      scrollTopRef.current = el.scrollTop
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    return () => el.removeEventListener("scroll", onScroll)
  }, [])

  return { scrollRef, contentRef }
}
