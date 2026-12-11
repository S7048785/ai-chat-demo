"use client"

import type { UiProps } from "@/lib/api"
import { DateCard } from "./date-card"

/**
 * A2UI 组件分发：按 `props.component` 选渲染器。
 *
 * 三条约定：
 * - **不认识的组件渲染成 null**，不画「暂不支持」的占位 —— 工具产出的文本摘要
 *   （如「今天公历 2026/12/11，农历丙午年十一月初三。」）本来就在消息里，
 *   信息不会丢，多一块占位反而碍眼。
 * - 判别字段就是 `props.component`，类型收窄交给 TS 的 switch。
 * - 加组件：写渲染器 + 在下面的 switch 加一个 case，别的地方不用动。
 */
export function UiPart({ props }: { props: UiProps }) {
  switch (props.component) {
    case "date-card":
      return <DateCard props={props} />
    default:
      return null
  }
}
