"use client";

import React from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  Legend,
  ComposedChart,
  Treemap,
  ReferenceLine,
} from "recharts";
import type { MonthlyReturnPoint, PortfolioValuePoint, YieldPoint } from "@/lib/portfolioAllocation";
import type { TreemapSeriesNode } from "@/lib/portfolioTreemap";

export const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "hsl(var(--background))",
    border: "1px solid hsl(var(--border))",
    borderRadius: "8px",
    color: "hsl(var(--foreground))",
    fontSize: "12px",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
  },
  cursor: { fill: "hsl(var(--muted))" },
};

type RiskPoint = { name: string; value: number; color: string };

interface BaseProps {
  height: number;
  reducedMotion: boolean;
}

type ChartPrimitivesProps = BaseProps &
  (
    | {
        kind: "portfolio";
        data: PortfolioValuePoint[];
        formatCurrency: (value: number) => string;
        formatMonth: (month: string) => string;
        valueLabel: string;
      }
    | {
        kind: "yield";
        data: YieldPoint[];
        formatPercentage: (value: number) => string;
        valueLabel: string;
      }
    | {
        kind: "risk";
        data: RiskPoint[];
        formatPercentage: (value: number) => string;
        onRiskSegmentClick?: (riskTier: string) => void;
        segmentLabel: (name: string, value: string) => string;
        allocationLabel: string;
      }
    | {
        kind: "monthly";
        data: MonthlyReturnPoint[];
        formatPercentage: (value: number) => string;
        valueLabel: string;
      }
    | {
        kind: "treemap";
        data: TreemapSeriesNode[];
      }
    | {
        kind: "benchmark";
        data: PortfolioValuePoint[];
        formatCurrency: (value: number) => string;
        valueLabel: string;
        portfolioLabel: string;
        benchmark?: {
          key?: string;
          label?: string;
          labelKey?: string;
          defaultLabel?: string;
          color: string;
          dash: string;
        };
      }
  );

export default function ChartPrimitives(props: ChartPrimitivesProps) {
  const { height, reducedMotion } = props;

  if (props.kind === "portfolio") {
    const { data, formatCurrency, formatMonth, valueLabel } = props;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }} accessibilityLayer>
          <defs>
            <linearGradient id="portfolioGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.3} />
              <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
            </linearGradient>
          </defs>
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
            tickFormatter={(value) => formatCurrency(Number(value))}
          />
          <Tooltip
            {...TOOLTIP_STYLE}
            formatter={(value) => [formatCurrency(Number(value)), valueLabel]}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="hsl(var(--primary))"
            fill="url(#portfolioGrad)"
            strokeWidth={2}
            isAnimationActive={!reducedMotion}
          />
        </AreaChart>
      </ResponsiveContainer>
    );
  }

  if (props.kind === "yield") {
    const { data, formatPercentage, valueLabel } = props;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }} accessibilityLayer>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
          <XAxis
            dataKey="month"
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(value) => formatPercentage(Number(value))}
          />
          <Tooltip
            {...TOOLTIP_STYLE}
            formatter={(value) => [formatPercentage(Number(value)), valueLabel]}
          />
          <Line
            type="monotone"
            dataKey="yield"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
            dot={false}
            isAnimationActive={!reducedMotion}
          />
        </LineChart>
      </ResponsiveContainer>
    );
  }

  if (props.kind === "risk") {
    const { data, formatPercentage, onRiskSegmentClick, segmentLabel, allocationLabel } = props;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <PieChart accessibilityLayer>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            outerRadius={80}
            label={({ name, value }) =>
              segmentLabel(String(name), formatPercentage(Number(value)))
            }
            onClick={(entry) => {
              const name = (entry as { name?: unknown }).name;
              if (name !== undefined) onRiskSegmentClick?.(String(name));
            }}
            style={{ cursor: onRiskSegmentClick ? "pointer" : "default" }}
            isAnimationActive={!reducedMotion}
          >
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            {...TOOLTIP_STYLE}
            formatter={(value) => [formatPercentage(Number(value)), allocationLabel]}
          />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (props.kind === "monthly") {
    const { data, formatPercentage, valueLabel } = props;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }} accessibilityLayer>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
          <XAxis
            dataKey="month"
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(value) => formatPercentage(Number(value))}
          />
          <Tooltip
            {...TOOLTIP_STYLE}
            formatter={(value) => [formatPercentage(Number(value)), valueLabel]}
          />
          <ReferenceLine y={0} stroke="hsl(var(--border))" />
          <Bar dataKey="return" radius={[4, 4, 0, 0]} isAnimationActive={!reducedMotion}>
            {data.map((entry, index) => (
              <Cell
                key={`cell-${index}`}
                fill={entry.return >= 0 ? "hsl(var(--primary))" : "hsl(var(--destructive))"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    );
  }

  if (props.kind === "treemap") {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <Treemap
          data={props.data}
          dataKey="size"
          stroke="hsl(var(--background))"
          fill="hsl(var(--primary))"
          aspectRatio={4 / 3}
        >
          {props.data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Treemap>
      </ResponsiveContainer>
    );
  }

  const { data, formatCurrency, valueLabel, portfolioLabel, benchmark } = props;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }} accessibilityLayer>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
        <XAxis
          dataKey="month"
          tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value) => formatCurrency(Number(value))}
        />
        <Tooltip
          {...TOOLTIP_STYLE}
          formatter={(value) => [formatCurrency(Number(value)), valueLabel]}
        />
        <Legend />
        <Area
          type="monotone"
          dataKey="value"
          name={portfolioLabel}
          stroke="hsl(var(--primary))"
          fill="hsl(var(--primary))"
          fillOpacity={0.15}
          strokeWidth={2}
          isAnimationActive={!reducedMotion}
        />
        {benchmark?.key && (
          <Line
            type="monotone"
            dataKey={benchmark.key}
            name={benchmark.label ?? benchmark.defaultLabel ?? benchmark.labelKey}
            stroke={benchmark.color}
            strokeDasharray={benchmark.dash}
            strokeWidth={2}
            isAnimationActive={!reducedMotion}
            dot={false}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
