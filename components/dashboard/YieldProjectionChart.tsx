"use client";

import React from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { isRTL } from "@/i18n/config";
import type { YieldProjectionPoint } from "@/lib/utils";

export interface YieldProjectionChartProps {
  data: YieldProjectionPoint[];
  locale: string;
  formatCurrency: (value: number, currency: string) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}

export function YieldProjectionChart({
  data,
  locale,
  formatCurrency,
  formatNumber,
}: YieldProjectionChartProps) {
  const rtl = isRTL(locale);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 20, right: 10, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="colorPortfolio" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#14b8a6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#27272a" />
        <XAxis
          dataKey="monthName"
          axisLine={false}
          tickLine={false}
          tick={{ fill: "#71717a", fontSize: 12 }}
          dy={10}
          reversed={rtl}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fill: "#71717a", fontSize: 12 }}
          tickFormatter={(value) => `${formatNumber(Number(value) / 1000, { maximumFractionDigits: 0 })}k`}
          orientation={rtl ? "right" : "left"}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "#18181b",
            border: "1px solid #27272a",
            borderRadius: "8px",
          }}
          itemStyle={{ fontSize: "12px" }}
          labelStyle={{ color: "#71717a", marginBottom: "4px" }}
          formatter={(value) => [formatCurrency(Number(value), "USDC"), ""]}
        />
        <Legend
          verticalAlign="top"
          height={40}
          iconType="circle"
          wrapperStyle={{ fontSize: "12px", color: "#71717a" }}
        />
        <Area
          name="Projected Portfolio"
          type="monotone"
          dataKey="portfolio"
          stroke="#14b8a6"
          strokeWidth={2}
          fillOpacity={1}
          fill="url(#colorPortfolio)"
          animationDuration={1000}
        />
        <Area
          name="T-Bills (5%)"
          type="monotone"
          dataKey="tbills"
          stroke="#818cf8"
          strokeWidth={2}
          fill="transparent"
          strokeDasharray="5 5"
          animationDuration={1000}
        />
        <Area
          name="Savings (4%)"
          type="monotone"
          dataKey="savings"
          stroke="#94a3b8"
          strokeWidth={2}
          fill="transparent"
          strokeDasharray="5 5"
          animationDuration={1000}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
