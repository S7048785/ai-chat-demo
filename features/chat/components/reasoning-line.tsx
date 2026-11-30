"use client"

import { useState } from "react"
import { CircleCheckIcon, LoaderCircleIcon } from "lucide-react"

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"

/**
 * 一条思考链（UIMessage 的 reasoning part）。
 *
 * 交互照 shadcn ai-elements 的契约：
 * - 流式中默认展开，流式结束默认收起；
 * - 用户一旦手动点过，就以用户的选择为准，不再跟随 streaming 状态。
 *
 * `open ?? running` 里的 undefined 不是多余的：受控 Collapsible 需要一个确定的
 * 布尔值，但「用户没表过态」和「用户主动收起」是两种不同的 false，混在一起会
 * 导致用户收起后下一次渲染又被强行展开。
 *
 * 用法：必须包在 <Trace> 里（Trace 负责多行之间的间距与聚焦样式）。
 */
export function ReasoningLine({ text, running }: { text: string; running: boolean }) {
  const [open, setOpen] = useState<boolean>()

  const line = (
    <TraceLine status={running ? "running" : undefined}>
      <TraceIcon>
        {running ? <LoaderCircleIcon className="animate-spin" /> : <CircleCheckIcon />}
      </TraceIcon>
      <TraceTitle>{running ? "思考中" : "已思考"}</TraceTitle>
    </TraceLine>
  )

  // 还没有任何文本时只渲染一行占位：既没有内容可展开，也避免出现空面板
  if (text.length === 0) return line

  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap">{text}</TraceCollapsibleContent>
    </TraceCollapsible>
  )
}
