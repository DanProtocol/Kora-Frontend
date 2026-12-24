"use client";

import React, { useState } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Sector } from "recharts";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/hooks/useFormatters";
import type { AllocationSlice } from "@/lib/portfolioAllocation";

export interface PortfolioDonutChartProps {
  slices: AllocationSlice[];
  title: string;
  activeValue: string | null;
  cellOpacity: (name: string) => number;
  onSegmentClick: (value: string) => void;
}

function ActiveShape(props: {
  cx?: number;
  cy?: number;
  innerRadius?: number;
  outerRadius?: number;
  startAngle?: number;
  endAngle?: number;
  fill?: string;
  payload?: AllocationSlice;
  percent?: number;
}) {
  const { formatPercentage } = useFormatters();
  const {
    cx = 0,
    cy = 0,
    innerRadius = 0,
    outerRadius = 0,
    startAngle = 0,
    endAngle = 0,
    fill,
    payload,
    percent = 0,
  } = props;

  return (
    <g>
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={innerRadius - 4}
        outerRadius={outerRadius + 8}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        opacity={1}
      />
      <text x={cx} y={cy - 8} textAnchor="middle" fill="#e4e4e7" fontSize={13} fontWeight={700}>
        {payload?.name}
      </text>
      <text x={cx} y={cy + 10} textAnchor="middle" fill="#14b8a6" fontSize={12} fontWeight={600}>
        {formatPercentage(percent * 100, 1)}
      </text>
    </g>
  );
}

function DonutTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: AllocationSlice }>;
}) {
  const { formatCurrency, formatPercentage } = useFormatters();
  if (!active || !payload?.length) return null;
  const { name, value, percent } = payload[0].payload;
  return (
    <div
      style={{
        background: "rgba(24,24,27,0.95)",
        border: "1px solid #27272a",
        borderRadius: 8,
        padding: "8px 12px",
        color: "#e4e4e7",
        fontSize: 12,
        minWidth: 160,
      }}
    >
      <p style={{ fontWeight: 700, marginBottom: 4, color: "#f4f4f5" }}>{name}</p>
      <p style={{ color: "#14b8a6", fontWeight: 600 }}>
        {formatCurrency(value, "USDC", true)}
      </p>
      <p style={{ color: "#71717a" }}>{formatPercentage(percent * 100, 1)} of portfolio</p>
      <p style={{ color: "#a1a1aa", marginTop: 4 }}>Click to browse marketplace</p>
    </div>
  );
}

export function PortfolioDonutChart({
  slices,
  title,
  activeValue,
  cellOpacity,
  onSegmentClick,
}: PortfolioDonutChartProps) {
  const t = useTranslations("portfolioDonut");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  return (
    <div className="w-full" style={{ height: 180 }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={slices}
            cx="50%"
            cy="50%"
            innerRadius={52}
            outerRadius={72}
            paddingAngle={2}
            dataKey="value"
            activeIndex={hoverIndex ?? undefined}
            activeShape={ActiveShape}
            onMouseEnter={(_, index) => setHoverIndex(index)}
            onMouseLeave={() => setHoverIndex(null)}
            onClick={(_, index) => {
              const slice = slices[index];
              if (slice) onSegmentClick(slice.name);
            }}
            style={{ cursor: "pointer" }}
            aria-label={t("chartAria", { title })}
          >
            {slices.map((slice) => (
              <Cell
                key={slice.name}
                fill={slice.color}
                opacity={cellOpacity(slice.name)}
                stroke={activeValue === slice.name ? slice.color : "transparent"}
                strokeWidth={activeValue === slice.name ? 2 : 0}
              />
            ))}
          </Pie>
          <Tooltip content={<DonutTooltip />} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
