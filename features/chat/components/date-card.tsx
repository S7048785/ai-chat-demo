"use client";

import type { DateCardProps } from "@/lib/api";

/**
 * 日期卡片（A2UI 组件 `date-card`）。
 *
 * 数据完全来自 `props`，组件本身不取数、不读 store —— 它只是后端产物的渲染器。
 * 大号公历 + 小号农历：`lunar.formatted` 已经自带「农历」前缀，所以不再加标签，
 * 否则会出现「农历 农历丙午年…」。
 */
export function DateCard({ props }: { props: DateCardProps }) {
  return (
    <div className="w-fit min-w-60 rounded-xl border bg-card px-5 py-4 text-card-foreground">
      <p className="text-2xl font-medium tabular-nums tracking-tight">
        {props.solar.formatted}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {props.lunar.formatted}
      </p>
    </div>
  );
}
