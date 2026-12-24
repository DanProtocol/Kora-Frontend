"use client";

import React from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { VariancePoint } from "@/lib/yieldVariance";
import { TOOLTIP_STYLE } from "@/components/analytics/chartPrimitives";

export interface YieldVarianceChartBodyProps {
  series: VariancePoint[];
  description: string;
  compact: boolean;
  allValuesIdentical: boolean;
  formatMonth: (month: string) => string;
  money: (value: number) => string;
  expectedLabel: string;
  realizedLabel: string;
}

export default function YieldVarianceChartBody({
  series,
  description,
  compact,
  allValuesIdentical,
  formatMonth,
  money,
  expectedLabel,
  realizedLabel,
}: YieldVarianceChartBodyProps) {
  return (
    <div role="img" aria-label={description}>
      <ResponsiveContainer width="100%" height={compact ? 180 : 240}>
        <ComposedChart
          data={series}
          margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
          accessibilityLayer
        >
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
          <XAxis
            dataKey="month"
            tickFormatter={formatMonth}
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(value) => money(Number(value))}
          />
          <Tooltip
            {...TOOLTIP_STYLE}
            formatter={(value, name) => [money(Number(value)), String(name)]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            dataKey="expected"
            name={expectedLabel}
            fill="hsl(var(--muted-foreground))"
            fillOpacity={0.35}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
          />
          {!allValuesIdentical && (
            <Line
              type="monotone"
              dataKey="realized"
              name={realizedLabel}
              stroke="hsl(var(--primary))"
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
